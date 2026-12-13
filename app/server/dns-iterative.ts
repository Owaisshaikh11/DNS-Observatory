/**
 * dns-iterative
 *
 * The core of the DNS Observatory visualizer. Performs full iterative DNS
 * resolution by querying each tier of the hierarchy in sequence:
 *
 *   Client → Local Custom DNS → Root (RD=0) → TLD (RD=0) → Authoritative (RD=0)
 *
 * Every hop is captured with:
 *   - Exact RTT (latency)
 *   - Cumulative elapsed time
 *   - Full parsed response (answers, authority, additional sections)
 *   - DNSSEC presence flags
 *   - GeoIP metadata for the queried server
 *   - Raw hex bytes of the response packet
 *   - A human-readable description of what happened at this step
 *   - Fixed (x, y) tree positions for the SVG visualizer
 *
 * Also exports benchmarkResolvers() for comparing Cloudflare vs Google RTTs.
 */

// Plain (non-`node:`) specifiers, verbatim from the JS original:
// Node bypasses require.cache for `node:`-prefixed builtins, which
// the characterization fixtures' socket fakes rely on.
import dgram from "dgram";
import net from "net";
// logger and root-hints use `export =` (their JS-era types); the
// server compiles to CommonJS without esModuleInterop, so
// `import = require` is the correct interop form (see the
// eslint.config.js override for server TS).
import logger = require("./logger");
import ROOT_SERVERS = require("./root-hints");
import { buildDnsQuery } from "./lib/dns-writer";
import { parseDnsResponse, parseQuery, createResponse } from "./lib/dns-parser";
import { lookupGeoIp } from "./geoip-service";
import type {
  BenchmarkResolverResult,
  BenchmarkResult,
  BuiltHop,
  CnameChainEntry,
  CnameRedirectHop,
  EngineHop,
  GeoIpResult,
  HopAttempt,
  HopGeo,
  HttpRecordTypeName,
  ParallelQuery,
  ParsedDnsResponse,
  ParsedQuery,
  TraceEdge,
  TraceResult,
  WireRecordTypeName,
} from "../shared/contracts";

/**
 * Narrowing for catch variables (spec #14 Q21): Error instances
 * contribute their message; anything else is stringified. Real
 * throw sites here (dgram/net sockets, the DNS parser) always
 * throw Errors, so observable error strings match the
 * pre-conversion behavior.
 */
function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The `code` property of a Node system error, when present. */
function errorCode(err: unknown): string | undefined {
  if (err instanceof Error && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  return undefined;
}

// ── Record type name → number ──────────────────────────────────────────────
const TYPE_NUMBERS: Record<string, number> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  SOA: 6,
  PTR: 12,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  SRV: 33,
};

/** Record type number for a name, falling back to A (1) exactly as the JS `|| TYPE_NUMBERS.A` did. */
function typeNumberFor(name: string): number {
  return TYPE_NUMBERS[name] || 1;
}



// ── UDP Query ──────────────────────────────────────────────────────────────

/**
 * Sends a raw DNS query buffer over UDP and waits for a response.
 * Matches the response by TX ID to avoid accepting stray packets.
 *
 * @param {string} ip          - Target DNS server IP
 * @param {number} port        - Target port (usually 53)
 * @param {Buffer} queryBuffer - Raw DNS query packet
 * @param {number} timeoutMs   - Max wait time in milliseconds
 * @returns {Promise<Buffer>}  - Raw DNS response packet
 */
function sendUdpQuery(ip: string, port: number, queryBuffer: Buffer, timeoutMs = 3000): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const expectedTxId = queryBuffer.readUInt16BE(0);
    let settled = false;

    const finish = (err: Error | null, result?: Buffer): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch { /* already closed */ }
      if (err) reject(err); else resolve(result!);
    };

    const timer = setTimeout(() => {
      finish(new Error(`Timeout querying ${ip}:${port} after ${timeoutMs}ms`));
    }, timeoutMs);

    socket.on('message', (msg) => {
      if (msg.length >= 2 && msg.readUInt16BE(0) === expectedTxId) {
        finish(null, msg);
      }
    });

    socket.on('error', (err) => finish(err));

    socket.send(queryBuffer, port, ip, (err) => {
      if (err) finish(err);
    });
  });
}

/**
 * Sends a raw DNS query buffer over TCP to a target DNS server.
 * Prefixes the query with its 2-byte Big-Endian length header and reads the response length.
 * Cleanly destroys the socket under all conditions to prevent leaks.
 *
 * @param {string} ip          - Target DNS server IP
 * @param {number} port        - Target port (usually 53)
 * @param {Buffer} queryBuffer - Raw DNS query packet
 * @param {number} timeoutMs   - Max wait time in milliseconds
 * @returns {Promise<Buffer>}  - Raw DNS response packet (excluding length prefix)
 */
function sendTcpQuery(ip: string, port: number, queryBuffer: Buffer, timeoutMs = 3000): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    let receivedBuffer = Buffer.alloc(0);
    let expectedLength: number | null = null;

    const finish = (err: Error | null, result?: Buffer): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
        /* already destroyed */
      }
      if (err) reject(err); else resolve(result!);
    };

    const timer = setTimeout(() => {
      finish(new Error(`Timeout querying ${ip}:${port} over TCP after ${timeoutMs}ms`));
    }, timeoutMs);

    socket.connect(port, ip, () => {
      // 2-Byte Length Rule: Prefix outgoing query buffers with their 2-byte Big-Endian length header
      const lenBuffer = Buffer.alloc(2);
      lenBuffer.writeUInt16BE(queryBuffer.length, 0);
      const payload = Buffer.concat([lenBuffer, queryBuffer]);
      socket.write(payload);
    });

    socket.on('data', (chunk) => {
      // Concatenate incoming stream chunks
      receivedBuffer = Buffer.concat([receivedBuffer, chunk]);

      if (expectedLength === null && receivedBuffer.length >= 2) {
        expectedLength = receivedBuffer.readUInt16BE(0);
      }

      // Only resolve when the received buffer size is >= 2 bytes + the expected packet length
      if (expectedLength !== null && receivedBuffer.length >= 2 + expectedLength) {
        const dnsPacket = receivedBuffer.slice(2, 2 + expectedLength);
        finish(null, dnsPacket);
      }
    });

    socket.on('error', (err) => finish(err));

    socket.on('close', () => {
      if (!settled) {
        finish(new Error(`TCP socket closed before response was fully received`));
      }
    });
  });
}

/**
 * Performs a single DNS hop: builds a query packet, sends it, parses the
 * response, and measures the round-trip time. Handles automatic TCP failover.
 *
 * @param {string} ip      - DNS server IP address to query
 * @param {number} port    - DNS server port (usually 53)
 * @param {string} domain  - Domain name to look up
 * @param {number} typeNum - Record type number
 * @param {object} opts    - { recursionDesired, dnssecOk, timeoutMs }
 * @returns {Promise<{parsed, latencyMs, byteLength, queryHex, queryPacket, resolvedOverTcp}>}
 */
interface PerformHopOptions {
  recursionDesired?: boolean;
  dnssecOk?: boolean;
  timeoutMs?: number;
}

interface HopResult {
  parsed: ParsedDnsResponse;
  latencyMs: number;
  byteLength: number;
  queryHex: string;
  queryPacket: ParsedQuery | null;
  resolvedOverTcp: boolean | undefined;
  failureReason: string | undefined;
  attempts: HopAttempt[];
}

async function performHop(ip: string, port: number, domain: string, typeNum: number, opts: PerformHopOptions = {}): Promise<HopResult> {
  const query = buildDnsQuery(domain, typeNum, {
    recursionDesired: opts.recursionDesired || false,
    dnssecOk: opts.dnssecOk !== false, // default true for DNSSEC visibility
  });

  const queryHex = [...query].map(b => b.toString(16).padStart(2, '0')).join(' ');
  let queryPacket: ParsedQuery | null = null;
  try {
    queryPacket = parseQuery(query);
    queryPacket.rawHex = queryHex;
  } catch (err) {
    logger.error({ err }, `[Iterative] Failed to parse request query buffer: ${errorMessage(err)}`);
  }

  const attempts: HopAttempt[] = [];
  const start = Date.now();
  let rawResponse: Buffer | null = null;
  let latencyMs: number;
  let resolvedOverTcp: boolean | undefined;
  let failureReason: string | undefined;
  let parsed: ParsedDnsResponse;

  const udpStart = Date.now();
  try {
    rawResponse = await sendUdpQuery(ip, port, query, opts.timeoutMs || 3000);
    const udpLatency = Date.now() - udpStart;
    latencyMs = Date.now() - start;
    parsed = parseDnsResponse(rawResponse);
    attempts.push({
      protocol: 'UDP',
      success: true,
      latencyMs: udpLatency,
      byteLength: rawResponse.length,
      rcode: parsed.rcode,
      isTruncated: parsed.isTruncated,
      queryPacket,
      responsePacket: {
        rawHex: [...rawResponse].map(b => b.toString(16).padStart(2, '0')).join(' '),
      },
    });
  } catch (err) {
    const udpLatency = Date.now() - udpStart;
    latencyMs = Date.now() - start;
    const expectedTxId = query.readUInt16BE(0);
    parsed = {
      id: expectedTxId,
      flags: ['QR'],
      rawFlags: 0x8002, // SERVFAIL
      opcode: 'QUERY',
      opcodeNum: 0,
      rcode: 'SERVFAIL',
      rcodeNum: 2,
      qdcount: 0,
      ancount: 0,
      nscount: 0,
      arcount: 0,
      isAuthoritative: false,
      isTruncated: false,
      isRecursionAvail: false,
      questions: [],
      answers: [],
      authority: [],
      additional: [],
      dnssec: { rrsigPresent: false, dnskeyPresent: false, dsPresent: false },
      dnssecPresent: false,
      rawHex: '',
    };
    failureReason = `UDP Query Failed: ${errorMessage(err)}. The nameserver did not respond or was unreachable over UDP port 53.`;
    attempts.push({
      protocol: 'UDP',
      success: false,
      latencyMs: udpLatency,
      error: errorMessage(err),
      rcode: 'SERVFAIL',
      queryPacket,
    });
  }

  // Fallback Trigger: Inspect parsed UDP response. If truncated, retry over TCP.
  if (!failureReason && parsed.isTruncated) {
    logger.info(`[Iterative] UDP response truncated for ${domain}, retrying query over TCP to ${ip}:${port}...`);
    const tcpStart = Date.now();
    try {
      const tcpResponse = await sendTcpQuery(ip, port, query, opts.timeoutMs || 3000);
      const tcpLatency = Date.now() - tcpStart;
      latencyMs = Date.now() - start; // recalculate overall latency
      rawResponse = tcpResponse;
      parsed = parseDnsResponse(rawResponse);
      resolvedOverTcp = true;
      attempts.push({
        protocol: 'TCP',
        success: true,
        latencyMs: tcpLatency,
        byteLength: rawResponse.length,
        rcode: parsed.rcode,
        isTruncated: false,
        queryPacket,
        responsePacket: {
          rawHex: [...rawResponse].map(b => b.toString(16).padStart(2, '0')).join(' '),
        },
      });
    } catch (err) {
      const tcpLatency = Date.now() - tcpStart;
      logger.error(`[Iterative] TCP failover failed to ${ip}:${port} for ${domain}: ${errorMessage(err)}`);
      // Graceful Failures: fail the hop gracefully by returning a mock SERVFAIL response
      latencyMs = Date.now() - start;
      const expectedTxId = query.readUInt16BE(0);
      parsed = {
        id: expectedTxId,
        flags: ['QR'],
        rawFlags: 0x8002, // QR=1, RCODE=SERVFAIL
        opcode: 'QUERY',
        opcodeNum: 0,
        rcode: 'SERVFAIL',
        rcodeNum: 2,
        qdcount: 0,
        ancount: 0,
        nscount: 0,
        arcount: 0,
        isAuthoritative: false,
        isTruncated: false,
        isRecursionAvail: false,
        questions: [],
        answers: [],
        authority: [],
        additional: [],
        dnssec: { rrsigPresent: false, dnskeyPresent: false, dsPresent: false },
        dnssecPresent: false,
        rawHex: '',
      };

      // Formulate detailed, human-readable reasons for TCP failover failures
      const errMsg = errorMessage(err);
      if (errorCode(err) === 'ECONNREFUSED' || errMsg.includes('ECONNREFUSED')) {
        if (ip === '127.0.0.1' && port === 5354) {
          failureReason = `TCP Failover Failed: Connection refused to the local custom DNS server (127.0.0.1:5354). The custom DNS server only runs a UDP socket listener, and port 5354/TCP is closed/inactive.`;
        } else {
          failureReason = `TCP Failover Failed: Connection refused by nameserver ${ip}:${port} on TCP port 53. The target nameserver may not support TCP resolution, or port 53/TCP is closed.`;
        }
      } else if (errMsg.includes('timeout') || errMsg.includes('Timeout')) {
        failureReason = `TCP Failover Failed: Connection timed out to nameserver ${ip}:${port} over TCP port 53. The server failed to respond within ${opts.timeoutMs || 3000}ms, possibly due to a firewall blocking TCP traffic.`;
      } else {
        failureReason = `TCP Failover Failed: ${errMsg}. The TCP stream socket was reset or closed prematurely before the query complete.`;
      }
      attempts.push({
        protocol: 'TCP',
        success: false,
        latencyMs: tcpLatency,
        error: errMsg,
        rcode: 'SERVFAIL',
        queryPacket,
      });
      resolvedOverTcp = false;
    }
  }

  return { parsed, latencyMs, byteLength: rawResponse ? rawResponse.length : 0, queryHex, queryPacket, resolvedOverTcp, failureReason, attempts };
}

// ── Referral Extraction ────────────────────────────────────────────────────

/**
 * Extracts the first usable NS referral from a DNS response.
 * Looks for an NS record in the Authority section whose name appears in the
 * Additional section as a glue A record. Returns the NS hostname and its IP.
 *
 * @param {object} parsed - Parsed DNS response
 * @returns {{ nsName, ip, zone } | null}
 */
interface Referral {
  nsName: string;
  ip: string;
  zone: string;
}

function extractReferral(parsed: ParsedDnsResponse): Referral | null {
  // Build a map of hostname → IP from the additional (glue) records
  const glueMap = new Map<string, string>();
  for (const rec of parsed.additional) {
    if (rec.typeName === 'A' && typeof rec.value === 'string') {
      const host = rec.name.replace(/\.$/, '').toLowerCase();
      glueMap.set(host, rec.value);
    }
  }

  // Find the first NS in the authority section that has a glue record
  for (const rec of parsed.authority) {
    if (rec.typeName !== 'NS' || !rec.value) continue;
    const nsName = String(rec.value).replace(/\.$/, '').toLowerCase();
    const ip = glueMap.get(nsName);
    if (ip) {
      return { nsName, ip, zone: rec.name.replace(/\.$/, '') };
    }
  }

  return null; // no glue available
}

/**
 * When a referral response has NS records but no glue A records, we need to
 * resolve the NS hostname separately. We use Cloudflare (1.1.1.1) with RD=1
 * for this "cold" lookup — we're not tracing it, just getting an IP.
 */
async function resolveNsHostname(nsHostname: string, resolverIp = '1.1.1.1'): Promise<string | null> {
  const query = buildDnsQuery(nsHostname, typeNumberFor('A'), {
    recursionDesired: true,
    dnssecOk: false,
  });
  try {
    const raw = await sendUdpQuery(resolverIp, 53, query, 3000);
    const parsed = parseDnsResponse(raw);
    const aRecord = parsed.answers.find(r => r.typeName === 'A');
    // The parser's A values are always strings (sentinels included).
    return aRecord ? aRecord.value as string : null;
  } catch (err) {
    logger.warn(`GeoIP/NS resolution failed querying custom resolver ${resolverIp}, falling back to 1.1.1.1. Error: ${errorMessage(err)}`);
    try {
      const raw = await sendUdpQuery('1.1.1.1', 53, query, 3000);
      const parsed = parseDnsResponse(raw);
      const aRecord = parsed.answers.find(r => r.typeName === 'A');
      return aRecord ? aRecord.value as string : null;
    } catch (fallbackErr) {
      logger.error(`Fallback query to 1.1.1.1 also failed: ${errorMessage(fallbackErr)}`);
      return null;
    }
  }
}

// ── Hop Builders ──────────────────────────────────────────────────────────

/**
 * Builds a structured hop object from the result of a DNS query.
 * This is the shape that the frontend's HopCard component consumes.
 */
/** Pre-reconstruction hop-edge shape (the engine clears these before rebuilding final edges). */
interface InterimEdge {
  from: string;
  to: string;
  label: string;
}

interface BuildHopInput {
  id: string;
  step: number;
  type: BuiltHop['type'];
  label: string;
  server: string | null;
  ip: string | null;
  port?: number | null;
  latencyMs: number;
  cumulativeMs: number;
  // The JS fallback reads a legacy `typeName` off parsed (the real
  // ParsedDnsResponse has none, so the fallback always yields ['A']
  // for parsed inputs; every internal caller passes queriedTypes).
  parsed?: (ParsedDnsResponse & { typeName?: HttpRecordTypeName }) | null;
  geo: HopGeo | GeoIpResult;
  description: string;
  byteLength?: number;
  queryDomain?: string | null;
  queriedTypes?: HttpRecordTypeName[];
  parallelQueries?: ParallelQuery[] | null;
  queryPacket?: ParsedQuery | null;
  resolvedOverTcp?: boolean;
  failureReason?: string | null;
  attempts?: HopAttempt[] | null;
}

function buildHop({ id, step, type, label, server, ip, port, latencyMs, cumulativeMs, parsed, geo, description, byteLength, queryDomain, queriedTypes, parallelQueries, queryPacket, resolvedOverTcp, failureReason, attempts }: BuildHopInput): BuiltHop {
  return {
    id,
    step,
    type,                                // 'CLIENT' | 'LOCAL' | 'ROOT' | 'TLD' | 'AUTH' | 'CNAME_REDIRECT'
    label,                               // human-readable label for the UI
    server,                              // hostname of the queried server
    ip,                                  // IP address of the queried server
    port: port || 53,
    latencyMs,
    cumulativeMs,                        // total time elapsed up to and including this hop
    resolvedOverTcp: resolvedOverTcp || false,
    failureReason: failureReason || null,
    attempts: attempts || null,
    description,                         // what happened here, in plain English
    geo,                                 // { flag, org, country, city, countryCode }
    queryDomain: queryDomain || null,
    queriedTypes: queriedTypes || (parsed?.typeName ? [parsed.typeName] : ['A']),
    parallelQueries: parallelQueries || null,
    queryPacket: queryPacket || null,
    response: parsed ? {
      id: parsed.id,
      rawFlags: parsed.rawFlags,
      flags: parsed.flags,
      qdcount: parsed.qdcount,
      ancount: parsed.ancount,
      nscount: parsed.nscount,
      arcount: parsed.arcount,
      questions: parsed.questions,
      rcode: parsed.rcode,
      answers: parsed.answers,
      authority: parsed.authority,
      additional: parsed.additional,
      dnssec: parsed.dnssec,
      rawHex: parsed.rawHex,
      byteLength: byteLength || null,
    } : null,
  };
}

// ── Main Trace Function ────────────────────────────────────────────────────

/**
 * Performs a full iterative DNS trace for a domain/type pair.
 *
 * Resolution path:
 *   1. CLIENT    — user's machine (no network, just a starting node)
 *   2. LOCAL     — custom DNS server (localhost:5354), checks local records
 *   3. ROOT      — one of the 13 root servers (RD=0), returns TLD referral
 *   4. TLD       — TLD nameserver (RD=0), returns authoritative referral
 *   5. AUTH      — authoritative nameserver (RD=0), returns final answer
 *
 * If the local server has an authoritative answer, steps 3–5 are skipped.
 * If "ALL" type is requested, the auth server is queried for multiple types.
 *
 * @param {string} domain     - Domain to resolve (e.g. "github.com")
 * @param {string} recordType - Record type string (e.g. "A", "MX", "ALL")
 * @returns {Promise<TraceResult>}
 */
async function iterativeTrace(domain: string, recordType: HttpRecordTypeName = 'A', resolverIp = '1.1.1.1', clientIp = '127.0.0.1'): Promise<TraceResult> {
  const hops: EngineHop[] = [];
  const edges: InterimEdge[] = [];
  let cumulative = 0;
  let dnssecPresent = false;
  const cnameChain: CnameChainEntry[] = [];
  let authZone: string | null = null;
  let authNs: string | null = null;
  let finalParsed: ParsedDnsResponse | null = null;

  // The HTTP layer validates recordType against HttpRecordTypeName
  // before calling; uppercase once here (the JS re-uppercased at
  // every use site) and keep the validated-set type for hop fields.
  const requestedType = recordType.toUpperCase() as HttpRecordTypeName;
  let currentDomain = domain.trim().toLowerCase().replace(/\.$/, '');
  let depth = 0;
  const maxDepth = 4;

  let clientCount = 0;
  let localCount = 0;
  let rootCount = 0;
  let tldCount = 0;
  let authCount = 0;
  let cnameCount = 0;

  while (depth < maxDepth) {
    const typeNum = typeNumberFor(requestedType);
    const isFirst = depth === 0;

    const clientHopId = `client-${clientCount++}`;
    const localHopId = `local-${localCount++}`;

    // 1. Stub Resolver Hop
    hops.push(buildHop({
      id: clientHopId,
      step: hops.length,
      type: 'CLIENT',
      label: isFirst ? 'Stub Resolver' : `Stub Resolver (${depth})`,
      server: null,
      ip: clientIp,
      port: null,
      latencyMs: 0,
      cumulativeMs: cumulative,
      parsed: null,
      geo: { flag: '💻', org: 'Local Machine', country: 'Local', city: null, countryCode: null },
      queryDomain: currentDomain,
      description: isFirst
        ? `Initiating iterative trace for ${currentDomain} [TYPE: ${requestedType}]. Querying configured Recursive Resolver (${resolverIp}).`
        : `CNAME target resolution: initiating query for ${currentDomain} [TYPE: ${requestedType}].`,
      queriedTypes: [requestedType],
      parallelQueries: null,
    }));

    if (!isFirst) {
      edges.push({
        from: `cname-${cnameCount - 1}`,
        to: clientHopId,
        label: `Resolve ${currentDomain}`
      });
    }

    // 2. Recursive Resolver Hop (Virtual Cache Check)
    hops.push(buildHop({
      id: localHopId,
      step: hops.length,
      type: 'LOCAL',
      label: isFirst ? 'Recursive Resolver' : `Recursive Resolver (${depth})`,
      server: 'dns-resolver',
      ip: resolverIp,
      port: 53,
      latencyMs: 0,
      cumulativeMs: cumulative,
      parsed: null,
      geo: { flag: '🖥️', org: 'Recursive Resolver', country: 'Resolver Gateway', city: null, countryCode: null },
      queryDomain: currentDomain,
      description: `Stub resolver queried the Recursive Resolver (${resolverIp}) for ${currentDomain}. No active cached record found. Initiating public iterative lookup.`,
      byteLength: 0,
      queriedTypes: [requestedType],
      parallelQueries: [],
      queryPacket: null,
      resolvedOverTcp: false,
      failureReason: null,
      attempts: [],
    }));
    edges.push({ from: clientHopId, to: localHopId, label: `Query ${currentDomain} ${requestedType}` });

    // 3. Iterative Tracing Start
    let iterativeLatency = 0;
    const rootServer = ROOT_SERVERS[Math.floor(Math.random() * ROOT_SERVERS.length)]!;
    let currentQueryServerIp = rootServer.ipv4;
    let currentQueryServerName = rootServer.name;
    let currentQueryServerZone = '.';
    let iterativeHopCount = 0;
    let previousNodeId = localHopId;
    let nextReferralLabel = 'Iterative (RD=0)';
    let isTracePathTerminal = false;

    while (!isTracePathTerminal) {
      let type: BuiltHop['type'], currentNodeId: string, label: string;

      if (iterativeHopCount === 0) {
        type = 'ROOT';
        currentNodeId = `root-${rootCount++}`;
        label = 'Root (.)';
      } else if (iterativeHopCount === 1) {
        type = 'TLD';
        currentNodeId = `tld-${tldCount++}`;
        label = `TLD (.${currentQueryServerZone})`;
      } else {
        type = 'AUTH';
        currentNodeId = `auth-${authCount++}`;
        label = 'AUTHORITATIVE';
      }

      let parsed: ParsedDnsResponse;
      let latencyMs: number;
      let byteLength: number;
      let queryPacket: ParsedQuery | null;
      let resolvedOverTcp: boolean | undefined;
      let failureReason: string | undefined;
      let attempts: HopAttempt[];

      try {
        const hopResult = await performHop(
          currentQueryServerIp, 53, currentDomain, typeNum, { dnssecOk: true }
        );
        parsed = hopResult.parsed;
        latencyMs = hopResult.latencyMs;
        byteLength = hopResult.byteLength;
        queryPacket = hopResult.queryPacket;
        resolvedOverTcp = hopResult.resolvedOverTcp;
        failureReason = hopResult.failureReason;
        attempts = hopResult.attempts;
      } catch (err) {
        cumulative += 1000;
        const failedGeo = await lookupGeoIp(currentQueryServerIp);
        hops.push(buildHop({
          id: currentNodeId,
          step: hops.length,
          type,
          label,
          server: currentQueryServerName,
          ip: currentQueryServerIp,
          port: 53,
          latencyMs: 0,
          cumulativeMs: cumulative,
          parsed: null,
          geo: failedGeo,
          queryDomain: currentDomain,
          description: `Query to resolver ${currentQueryServerName} (${currentQueryServerIp}) timed out or failed: ${errorMessage(err)}`,
          byteLength: 0,
          queriedTypes: [requestedType === 'ALL' ? 'A' : requestedType],
          parallelQueries: null,
          queryPacket: null,
          resolvedOverTcp: false,
          failureReason: `UDP Query Failed: ${errorMessage(err)}. The nameserver was unreachable or did not respond.`,
        }));
        edges.push({ from: previousNodeId, to: currentNodeId, label: nextReferralLabel });
        throw new Error(`SERVFAIL: resolver query failed: ${errorMessage(err)}`, { cause: err });
      }

      cumulative += latencyMs;
      const geo = await lookupGeoIp(currentQueryServerIp);
      if (parsed.dnssecPresent) dnssecPresent = true;

      const hasAnswers = parsed.answers && parsed.answers.length > 0;
      const isNXDomain = parsed.rcodeNum === 3;
      
      let ref = extractReferral(parsed);
      if (!ref && parsed.authority) {
        const nsRecord = parsed.authority.find(r => r.typeName === 'NS');
        if (nsRecord && nsRecord.value) {
          const nsName = String(nsRecord.value).replace(/\.$/, '');
          const resolvedIp = await resolveNsHostname(nsName, resolverIp);
          if (resolvedIp) {
            ref = { nsName, ip: resolvedIp, zone: nsRecord.name.replace(/\.$/, '') };
          }
        }
      }

      const isTerminal = hasAnswers || isNXDomain || !ref;

      if (isTerminal) {
        isTracePathTerminal = true;
        const parallelQueries: ParallelQuery[] = [{
          type: requestedType === 'ALL' ? 'A' : requestedType,
          latencyMs,
          byteLength,
          rcode: parsed.rcode,
          queryPacket,
          responsePacket: parsed,
          resolvedOverTcp,
          failureReason,
          attempts,
        }];

        const isCnameResponse = parsed.answers && parsed.answers.some(r => r.typeName === 'CNAME');

        if (requestedType === 'ALL' && !isNXDomain && !isCnameResponse) {
          const extraTypes: WireRecordTypeName[] = ['AAAA', 'MX', 'TXT', 'NS'];
          const extraResults = await Promise.allSettled(
            extraTypes.map(t => performHop(currentQueryServerIp, 53, currentDomain, typeNumberFor(t), { dnssecOk: false }))
          );

          extraResults.forEach((res, idx) => {
            const t = extraTypes[idx]!;
            if (res.status === 'fulfilled') {
              const val = res.value;
              parsed.answers.push(...val.parsed.answers);
              byteLength += val.byteLength;
              parallelQueries.push({
                type: t,
                latencyMs: val.latencyMs,
                byteLength: val.byteLength,
                rcode: val.parsed.rcode,
                queryPacket: val.queryPacket,
                responsePacket: val.parsed,
                resolvedOverTcp: val.resolvedOverTcp,
                failureReason: val.failureReason,
                attempts: val.attempts,
              });
            } else {
              parallelQueries.push({
                type: t,
                latencyMs: 0,
                byteLength: 0,
                rcode: 'TIMEOUT',
                error: errorMessage(res.reason),
                queryPacket: null,
                responsePacket: null,
                resolvedOverTcp: false,
                failureReason: `Query timed out or failed: ${errorMessage(res.reason)}`,
                attempts: null,
              });
            }
          });

          const latencies = parallelQueries.map(q => q.latencyMs);
          const maxParallelLatency = Math.max(...latencies);
          cumulative = cumulative - latencyMs + maxParallelLatency;
          latencyMs = maxParallelLatency;
        }

        let description: string;
        if (isNXDomain) {
          description = `Server ${currentQueryServerName} (${currentQueryServerIp}) returned NXDOMAIN. Domain does not exist.`;
        } else if (parsed.rcode !== 'NOERROR') {
          description = `Server ${currentQueryServerName} (${currentQueryServerIp}) returned error response: ${parsed.rcode}.`;
        } else if (parsed.answers && parsed.answers.length > 0) {
          const first = parsed.answers[0]!;
          const valStr = typeof first.value === 'string' ? first.value : JSON.stringify(first.value);
          description = `Server ${currentQueryServerName} (${currentQueryServerIp}) returned terminal answer. ${first.typeName} record: ${valStr}.${requestedType === 'ALL' ? ` Plus parallel queries resolved.` : ''}`;
        } else {
          description = `Server ${currentQueryServerName} (${currentQueryServerIp}) returned NOERROR with empty answer section (NODATA).`;
        }

        hops.push(buildHop({
          id: currentNodeId,
          step: hops.length,
          type,
          label,
          server: currentQueryServerName,
          ip: currentQueryServerIp,
          port: 53,
          latencyMs,
          cumulativeMs: cumulative,
          parsed,
          geo,
          queryDomain: currentDomain,
          description,
          byteLength,
          queriedTypes: requestedType === 'ALL' ? ['A', 'AAAA', 'MX', 'TXT', 'NS'] : [requestedType],
          parallelQueries,
          queryPacket,
          resolvedOverTcp,
          failureReason,
          attempts,
        }));
        edges.push({ from: previousNodeId, to: currentNodeId, label: nextReferralLabel });
        finalParsed = parsed;

        if (isFirst && iterativeHopCount >= 2) {
          authZone = currentQueryServerZone;
          authNs = currentQueryServerName;
        }

        const cnameRec = parsed.answers ? parsed.answers.find(r => r.typeName === 'CNAME' && r.name.replace(/\.$/, '').toLowerCase() === currentDomain) : null;
        if (cnameRec) {
          const cnameTarget = String(cnameRec.value).replace(/\.$/, '').toLowerCase();
          cnameChain.push({ from: currentDomain, to: cnameTarget });

          const hasTargetIp = parsed.answers.some(r => r.name.replace(/\.$/, '').toLowerCase() === cnameTarget && (r.typeName === 'A' || r.typeName === 'AAAA'));
          if (!hasTargetIp) {
            const cnameNodeId = `cname-${cnameCount++}`;
            hops.push({
              id: cnameNodeId,
              step: hops.length,
              type: 'CNAME_REDIRECT',
              label: 'CNAME Redirect',
              server: null,
              ip: null,
              port: null,
              latencyMs: 0,
              cumulativeMs: cumulative,
              description: `CNAME alias detected: ${currentDomain} points to ${cnameTarget}. Following redirection.`,
              geo: { flag: '🔗', org: 'CNAME Alias' },
              queryDomain: currentDomain,
              cnameFrom: currentDomain,
              cnameTo: cnameTarget,
              response: null,
              queriedTypes: [requestedType],
              parallelQueries: null,
            });
            edges.push({ from: currentNodeId, to: cnameNodeId, label: 'CNAME Alias' });

            currentDomain = cnameTarget;
            depth++;
          } else {
            depth = maxDepth;
          }
        } else {
          depth = maxDepth;
        }
      } else {
        const referral: Referral = ref!; // else-branch: !isTerminal implies a referral exists
        const refZoneLabel = referral.zone.includes('.') ? referral.zone : `.${referral.zone}`;
        const description = `Resolver ${currentQueryServerName} (${currentQueryServerIp}) returned a referral to nameserver ${referral.nsName} for zone ${refZoneLabel}.`;

        hops.push(buildHop({
          id: currentNodeId,
          step: hops.length,
          type,
          label,
          server: currentQueryServerName,
          ip: currentQueryServerIp,
          port: 53,
          latencyMs,
          cumulativeMs: cumulative,
          parsed,
          geo,
          queryDomain: currentDomain,
          description,
          byteLength,
          queriedTypes: [requestedType === 'ALL' ? 'A' : requestedType],
          parallelQueries: [{
            type: requestedType === 'ALL' ? 'A' : requestedType,
            latencyMs,
            byteLength,
            rcode: parsed.rcode,
            queryPacket,
            responsePacket: parsed,
            resolvedOverTcp,
            failureReason,
            attempts,
          }],
          queryPacket,
          resolvedOverTcp,
          failureReason,
          attempts,
        }));
        edges.push({ from: previousNodeId, to: currentNodeId, label: nextReferralLabel });

        currentQueryServerIp = referral.ip;
        currentQueryServerName = referral.nsName;
        currentQueryServerZone = referral.zone;
        previousNodeId = currentNodeId;
        nextReferralLabel = `NS ${refZoneLabel.startsWith('.') ? refZoneLabel : '.' + refZoneLabel} → ${referral.nsName}`;
        iterativeHopCount++;
      }

      iterativeLatency += latencyMs;
    }

    const localHopIndex = hops.findIndex(h => h.id === localHopId);
    const localHopCandidate = localHopIndex !== -1 ? hops[localHopIndex] : undefined;
    if (localHopCandidate && localHopCandidate.type !== 'CNAME_REDIRECT' && finalParsed) {
      const localHop = localHopCandidate;
      try {
        const queryBuffer = buildDnsQuery(localHop.queryDomain!, typeNum, { recursionDesired: true });
        const queryHex = [...queryBuffer].map(b => b.toString(16).padStart(2, '0')).join(' ');
        const queryPacket = parseQuery(queryBuffer);
        queryPacket.rawHex = queryHex;

        const mappedAnswers = (finalParsed.answers || []).map(ans => ({
          type: ans.typeNum,
          class: ans.class,
          ttl: ans.ttl,
          data: ans.value,
        }));

        const responseBuffer = createResponse(queryPacket, mappedAnswers, finalParsed.rcodeNum || 0);
        const responseParsed = parseDnsResponse(responseBuffer);

        localHop.latencyMs = iterativeLatency;
        localHop.queryPacket = queryPacket;
        localHop.response = {
          id: responseParsed.id,
          rawFlags: responseParsed.rawFlags,
          flags: responseParsed.flags,
          qdcount: responseParsed.qdcount,
          ancount: responseParsed.ancount,
          nscount: responseParsed.nscount,
          arcount: responseParsed.arcount,
          questions: responseParsed.questions,
          rcode: responseParsed.rcode,
          answers: responseParsed.answers,
          authority: responseParsed.authority,
          additional: responseParsed.additional,
          dnssec: responseParsed.dnssec,
          rawHex: responseParsed.rawHex,
          byteLength: responseBuffer.length,
        };
        localHop.byteLength = responseBuffer.length;
      } catch (err) {
        logger.error(`[Iterative] Failed to serialize authentic query/response for LOCAL resolver hop: ${errorMessage(err)}`);
      }
    }
  }

  // ── Reconstruct Edges & Assign Steps to Hops for Hub-and-Spoke ──────────────
  // The interim linear edges pushed above are discarded here (the JS
  // cleared the same array and rebuilt into it); finalEdges is the
  // rebuilt hub-and-spoke edge list returned in the trace result.
  const finalEdges: TraceEdge[] = [];

  const segments: EngineHop[][] = [];
  let currentSegment: EngineHop[] = [];
  for (const hop of hops) {
    currentSegment.push(hop);
    if (hop.type === 'CNAME_REDIRECT') {
      segments.push(currentSegment);
      currentSegment = [];
    }
  }
  if (currentSegment.length > 0) {
    segments.push(currentSegment);
  }

  let stepNum = 1;
  for (let sIdx = 0; sIdx < segments.length; sIdx++) {
    const seg = segments[sIdx]!;
    const clientHop = seg.find((h): h is BuiltHop => h.type === 'CLIENT');
    const localHop = seg.find((h): h is BuiltHop => h.type === 'LOCAL');
    const cnameHop = seg.find((h): h is CnameRedirectHop => h.type === 'CNAME_REDIRECT');
    const nsHops = seg.filter((h): h is BuiltHop => h.type === 'ROOT' || h.type === 'TLD' || h.type === 'AUTH');

    if (!clientHop || !localHop) continue;

    clientHop.step = stepNum;
    localHop.step = stepNum;

    // Step 1: Query (Stub → Recursive)
    finalEdges.push({
      step: stepNum++,
      from: clientHop.id,
      to: localHop.id,
      label: `Query (${requestedType}) — ${clientHop.queryDomain}`,
      type: 'query'
    });

    // Steps for nameservers
    for (const nsHop of nsHops) {
      nsHop.step = stepNum;

      // Step Query: Recursive → Nameserver
      finalEdges.push({
        step: stepNum++,
        from: localHop.id,
        to: nsHop.id,
        label: `Query (${(requestedType === 'ALL' && nsHop.type !== 'AUTH') ? 'A' : requestedType}) — ${nsHop.queryDomain}`,
        type: 'query'
      });

      // Step Response: Nameserver → Recursive
      const isReferral = nsHop.type === 'ROOT' || nsHop.type === 'TLD' || (nsHop.response?.authority?.some(r => r.typeName === 'NS') && !nsHop.response?.answers?.length);
      if (isReferral) {
        const authority = nsHop.response?.authority || [];
        const additional = nsHop.response?.additional || [];
        let zone = '';
        const nsRec = authority.find(r => r.typeName === 'NS');
        if (nsRec) {
          zone = nsRec.name.replace(/\.$/, '');
        }
        if (zone && !zone.startsWith('.')) {
          zone = '.' + zone;
        }
        const glueIps = additional
          .filter(r => r.typeName === 'A' && typeof r.value === 'string')
          .map(r => r.value);

        let label = `Referral — ${zone || '.'} NS`;
        if (glueIps.length > 0) {
          label += ` + Glue (${glueIps.slice(0, 2).join(', ')}${glueIps.length > 2 ? ', …' : ''})`;
        }

        finalEdges.push({
          step: stepNum++,
          from: nsHop.id,
          to: localHop.id,
          label,
          type: 'referral'
        });
      } else {
        const answers = nsHop.response?.answers || [];
        const rcode = nsHop.response?.rcode || 'NOERROR';
        let label: string;
        if (rcode === 'NXDOMAIN') {
          label = 'Answer — NXDOMAIN';
        } else if (answers.length > 0) {
          if (requestedType === 'ALL' && nsHop.type === 'AUTH') {
            const uniqueTypes = [...new Set(answers.map(ans => ans.typeName))];
            label = `Answer (${uniqueTypes.join(', ')}) — ${answers.length} records resolved`;
          } else {
            const firstAns = answers[0]!;
            const valStr = typeof firstAns.value === 'string' ? firstAns.value : JSON.stringify(firstAns.value);
            const ttlStr = firstAns.ttl !== undefined ? `, TTL ${firstAns.ttl}s` : '';
            label = `Answer (${firstAns.typeName}) — ${valStr}${ttlStr}`;
          }
        } else {
          label = `Answer — RCODE ${rcode}`;
        }

        finalEdges.push({
          step: stepNum++,
          from: nsHop.id,
          to: localHop.id,
          label,
          type: 'answer'
        });
      }
    }

    // Step Final Response: Recursive → Stub
    const lastNsHop = nsHops[nsHops.length - 1];
    const responseSource = lastNsHop || localHop;
    const rcode = responseSource.response?.rcode || 'NOERROR';
    const answers = responseSource.response?.answers || [];
    let responseLabel: string;
    if (rcode === 'NXDOMAIN') {
      responseLabel = 'Response — NXDOMAIN';
    } else if (answers.length > 0) {
      if (requestedType === 'ALL') {
        const uniqueTypes = [...new Set(answers.map(ans => ans.typeName))];
        responseLabel = `Response (${uniqueTypes.join(', ')}) — ${answers.length} records`;
      } else {
        const firstAns = answers[0]!;
        const valStr = typeof firstAns.value === 'string' ? firstAns.value : JSON.stringify(firstAns.value);
        responseLabel = `Response (${firstAns.typeName}) — ${valStr}`;
      }
    } else {
      responseLabel = `Response — RCODE ${rcode}`;
    }

    finalEdges.push({
      step: stepNum++,
      from: localHop.id,
      to: clientHop.id,
      label: responseLabel,
      type: 'answer'
    });

    if (cnameHop) {
      cnameHop.step = stepNum;
      const nextSeg = segments[sIdx + 1];
      const nextClientHop = nextSeg?.find((h): h is BuiltHop => h.type === 'CLIENT');

      finalEdges.push({
        step: stepNum++,
        from: clientHop.id,
        to: cnameHop.id,
        label: `CNAME Alias — ${cnameHop.cnameFrom} → ${cnameHop.cnameTo}`,
        type: 'referral'
      });

      if (nextClientHop) {
        finalEdges.push({
          step: stepNum++,
          from: cnameHop.id,
          to: nextClientHop.id,
          label: `Resolve ${cnameHop.cnameTo}`,
          type: 'query'
        });
      }
    }
  }

  return buildTraceResult({
    domain,
    recordType,
    hops,
    edges: finalEdges,
    finalParsed,
    dnssecPresent,
    cnameChain,
    authZone,
    authNs,
  });
}



// ── Benchmark ─────────────────────────────────────────────────────────────

/**
 * Compares resolution latency between Cloudflare (1.1.1.1) and Google (8.8.8.8)
 * by sending the same query to both in parallel and measuring the RTT.
 *
 * @param {string} domain     - Domain to benchmark
 * @param {string} recordType - Record type (e.g. "A")
 * @returns {Promise<{ cloudflare, google, domain, recordType }>}
 */
async function benchmarkResolvers(domain: string, recordType: HttpRecordTypeName = 'A'): Promise<BenchmarkResult> {
  const typeNum = typeNumberFor(recordType.toUpperCase());

  const measure = async (resolverIp: string, resolverName: string): Promise<BenchmarkResolverResult> => {
    const start = Date.now();
    try {
      const { parsed } = await performHop(resolverIp, 53, domain, typeNum, {
        recursionDesired: true,
        dnssecOk: false,
        timeoutMs: 5000,
      });
      return {
        resolver: resolverName,
        ip: resolverIp,
        latencyMs: Date.now() - start,
        rcode: parsed.rcode,
        answerCount: parsed.answers.length,
        answers: parsed.answers,
      };
    } catch (err) {
      return {
        resolver: resolverName,
        ip: resolverIp,
        latencyMs: Date.now() - start,
        rcode: 'TIMEOUT',
        answerCount: 0,
        answers: [],
        error: errorMessage(err),
      };
    }
  };

  const [cloudflare, google] = await Promise.all([
    measure('1.1.1.1', 'Cloudflare'),
    measure('8.8.8.8', 'Google'),
  ]);

  return { cloudflare, google, domain, recordType: recordType.toUpperCase() as HttpRecordTypeName };
}

// ── Result Builder ─────────────────────────────────────────────────────────

interface BuildTraceResultInput {
  domain: string;
  recordType: string;
  hops: EngineHop[];
  edges: TraceEdge[];
  finalParsed: ParsedDnsResponse | null;
  dnssecPresent?: boolean;
  cnameChain?: CnameChainEntry[];
  authZone?: string | null;
  authNs?: string | null;
}

function buildTraceResult({ domain, recordType, hops, edges, finalParsed, dnssecPresent = false, cnameChain = [], authZone = null, authNs = null }: BuildTraceResultInput): TraceResult {
  const totalLatency = hops.reduce((sum, hop) => sum + hop.latencyMs, 0);

  return {
    domain,
    recordType: recordType.toUpperCase() as HttpRecordTypeName,
    status: finalParsed ? finalParsed.rcode : 'UNKNOWN',
    totalLatency,
    dnssecPresent: dnssecPresent || (finalParsed ? finalParsed.dnssecPresent : false),
    answers: finalParsed ? finalParsed.answers : [],
    cnameChain,
    authZone,
    authNs,
    hopCount: hops.length,
    hops,
    edges,
    timestamp: Date.now(),
  };
}

export { iterativeTrace, benchmarkResolvers };

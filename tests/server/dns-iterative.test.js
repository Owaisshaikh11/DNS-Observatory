/**
 * Characterization fixtures for the compiled dns-iterative
 * (app/server/dns-iterative.ts -> app/server-dist/server/dns-iterative.js,
 * spec #14 Q8), pinned against unconverted behavior per spec #14 Q32
 * (Phase 3, #22): this suite was written and green against the JS
 * original before the TypeScript conversion, and every assertion is
 * unchanged after it (imports moved to the server-dist artifact in
 * Phase 4, #23).
 *
 * Seams: the public `iterativeTrace` / `benchmarkResolvers`
 * interfaces only. System boundaries are mocked from their real
 * contracts:
 *  - UDP (dgram) and TCP (net.Socket) sockets, seeded into
 *    require.cache before the module is imported (Vitest's ESM mock
 *    registry cannot intercept CJS require(), per Phase 2). Both
 *    plain and `node:` cache keys are seeded so the fakes intercept
 *    the JS original and the compiled TS alike. Responses are real
 *    wire packets built below and parsed by the real parser.
 *  - Root hints are seeded with a single loopback root server so
 *    the random root choice (exempt from byte-equality, #14) is
 *    deterministic and GeoIP takes its real private-IP path (no
 *    network, no MMDB) — hop `geo` therefore photographs the real
 *    lookupGeoIp attachment, `isp` field included.
 *
 * Latency, cumulative times, TXIDs and timestamps are exempt from
 * the equivalence contract and are only asserted loosely here.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

import { parseQuery } from '../../app/server-dist/server/lib/dns-parser.js';
import { writeDomainName } from '../../app/server-dist/server/lib/dns-writer.js';

process.env.LOG_LEVEL = 'silent';

const ROOT_IP = '127.0.0.10';
const TLD_IP = '127.0.0.20';
const AUTH_IP = '127.0.0.30';
const RESOLVER_IP = '127.0.0.53';
const CLIENT_IP = '127.0.0.99';

let udpHandler = () => null;
let tcpHandler = () => ({ error: new Error('no TCP handler configured') });
let udpCalls = [];
let tcpCalls = [];

function queryInfo(ip, port, query) {
  let name = null;
  let type = null;
  let rd = false;
  try {
    const parsed = parseQuery(query);
    const q = parsed.questions[0];
    name = q ? q.name : null;
    type = q ? q.type : null;
    rd = (parsed.rawFlags & 0x0100) !== 0;
  } catch {
    // keep nulls; the engine's own parse path surfaces real errors
  }
  return { ip, port, query, txId: query.readUInt16BE(0), name, type, rd };
}

class FakeUdpSocket {
  constructor() {
    this.handlers = {};
  }
  on(event, cb) {
    this.handlers[event] = cb;
    return this;
  }
  send(buffer, port, ip, cb) {
    const info = queryInfo(ip, port, Buffer.from(buffer));
    udpCalls.push(info);
    let result;
    try {
      result = udpHandler(info);
    } catch (err) {
      result = { error: err };
    }
    if (cb) cb(null, buffer.length);
    if (!result) return;
    if (result.error) {
      const err = result.error;
      queueMicrotask(() => this.handlers.error && this.handlers.error(err));
      return;
    }
    const packets = result.packets || (result.packet ? [result.packet] : []);
    for (const packet of packets) {
      queueMicrotask(() => this.handlers.message && this.handlers.message(Buffer.from(packet)));
    }
  }
  close() {}
}

class FakeTcpSocket {
  constructor() {
    this.handlers = {};
  }
  on(event, cb) {
    this.handlers[event] = cb;
    return this;
  }
  connect(port, ip, cb) {
    this.port = port;
    this.ip = ip;
    queueMicrotask(() => cb && cb());
  }
  write(payload) {
    const info = queryInfo(this.ip, this.port, Buffer.from(payload.slice(2)));
    tcpCalls.push(info);
    let result;
    try {
      result = tcpHandler(info);
    } catch (err) {
      result = { error: err };
    }
    queueMicrotask(() => {
      if (!result) return;
      if (result.error) {
        this.handlers.error && this.handlers.error(result.error);
        return;
      }
      if (result.close) {
        this.handlers.close && this.handlers.close();
        return;
      }
      if (result.packet) {
        const framed = Buffer.alloc(2 + result.packet.length);
        framed.writeUInt16BE(result.packet.length, 0);
        result.packet.copy(framed, 2);
        if (result.splitAt) {
          this.handlers.data && this.handlers.data(framed.slice(0, result.splitAt));
          queueMicrotask(() => this.handlers.data && this.handlers.data(framed.slice(result.splitAt)));
        } else {
          this.handlers.data && this.handlers.data(framed);
        }
      }
    });
  }
  destroy() {}
}

const nodeRequire = createRequire(import.meta.url);
const realDgram = nodeRequire('node:dgram');
const realNet = nodeRequire('node:net');
const fakeDgram = { ...realDgram, createSocket: () => new FakeUdpSocket() };
const fakeNet = { ...realNet, Socket: FakeTcpSocket };
for (const key of ['dgram', 'node:dgram']) {
  nodeRequire.cache[key] = { id: key, filename: key, loaded: true, exports: fakeDgram };
}
for (const key of ['net', 'node:net']) {
  nodeRequire.cache[key] = { id: key, filename: key, loaded: true, exports: fakeNet };
}
const rootHintsPath = nodeRequire.resolve('../../app/server-dist/server/root-hints.js');
nodeRequire.cache[rootHintsPath] = {
  id: rootHintsPath,
  filename: rootHintsPath,
  loaded: true,
  exports: [{ name: 'a.root-servers.net', ipv4: ROOT_IP, operator: 'Fixture', location: 'Fixture' }],
};

const { iterativeTrace, benchmarkResolvers } = await import('../../app/server-dist/server/dns-iterative.js');

// ── Wire packet builder (independent fixture source of truth) ─────────────

function rr(name, type, ttl, writeRdata) {
  return { name, type, ttl: ttl ?? 300, writeRdata };
}

const aRR = (name, ip, ttl) =>
  rr(name, 1, ttl, (buf, o) => {
    buf.set(ip.split('.').map((p) => Number(p)), o);
    return o + 4;
  });

const aaaaRR = (name, groups, ttl) =>
  rr(name, 28, ttl, (buf, o) => {
    groups.forEach((g, i) => buf.writeUInt16BE(g, o + i * 2));
    return o + 16;
  });

const nsRR = (name, target, ttl) =>
  rr(name, 2, ttl, (buf, o) => writeDomainName(buf, o, target));

const cnameRR = (name, target, ttl) =>
  rr(name, 5, ttl, (buf, o) => writeDomainName(buf, o, target));

const txtRR = (name, text, ttl) =>
  rr(name, 16, ttl, (buf, o) => {
    buf.writeUInt8(text.length, o);
    buf.write(text, o + 1, 'ascii');
    return o + 1 + text.length;
  });

const mxRR = (name, preference, exchange, ttl) =>
  rr(name, 15, ttl, (buf, o) => {
    buf.writeUInt16BE(preference, o);
    return writeDomainName(buf, o + 2, exchange);
  });

const soaRR = (name, ttl) =>
  rr(name, 6, ttl, (buf, o) => {
    let p = writeDomainName(buf, o, 'ns1.example.com');
    p = writeDomainName(buf, p, 'hostmaster.example.com');
    for (const v of [2024010101, 7200, 3600, 1209600, 3600]) {
      buf.writeUInt32BE(v, p);
      p += 4;
    }
    return p;
  });

const rrsigRR = (name, ttl) =>
  rr(name, 46, ttl, (buf, o) => {
    buf.writeUInt16BE(1, o);
    buf.writeUInt8(8, o + 2);
    buf.writeUInt8(2, o + 3);
    buf.writeUInt32BE(300, o + 4);
    buf.writeUInt32BE(1700000000, o + 8);
    buf.writeUInt32BE(1690000000, o + 12);
    buf.writeUInt16BE(12345, o + 16);
    return writeDomainName(buf, o + 18, 'example.com');
  });

function buildPacket(query, { flags = 0x8000, answers = [], authority = [], additional = [] } = {}) {
  const question = parseQuery(query).questions[0];
  const buf = Buffer.alloc(4096);
  buf.writeUInt16BE(query.readUInt16BE(0), 0);
  buf.writeUInt16BE(flags, 2);
  buf.writeUInt16BE(1, 4);
  buf.writeUInt16BE(answers.length, 6);
  buf.writeUInt16BE(authority.length, 8);
  buf.writeUInt16BE(additional.length, 10);
  let offset = writeDomainName(buf, 12, question.name);
  buf.writeUInt16BE(question.type, offset); offset += 2;
  buf.writeUInt16BE(question.class, offset); offset += 2;
  const writeRR = (record) => {
    offset = writeDomainName(buf, offset, record.name);
    buf.writeUInt16BE(record.type, offset); offset += 2;
    buf.writeUInt16BE(1, offset); offset += 2;
    buf.writeUInt32BE(record.ttl, offset); offset += 4;
    const rdlenAt = offset; offset += 2;
    const rdataStart = offset;
    offset = record.writeRdata(buf, offset);
    buf.writeUInt16BE(offset - rdataStart, rdlenAt);
  };
  answers.forEach(writeRR);
  authority.forEach(writeRR);
  additional.forEach(writeRR);
  return buf.slice(0, offset);
}

const referralPacket = (query, zone, nsName, glueIp) =>
  buildPacket(query, {
    authority: [nsRR(zone, nsName)],
    additional: glueIp ? [aRR(nsName, glueIp)] : [],
  });

const answerPacket = (query, answers, flags = 0x8400) => buildPacket(query, { flags, answers });

/** Root → TLD → AUTH glue-referral routing used by several scenarios. */
function happyPathRoutes({ authAnswers, authFlags, tldZone = 'example.com', tldNs = 'ns1.example.com' } = {}) {
  return (info) => {
    if (info.ip === ROOT_IP) {
      return { packet: referralPacket(info.query, 'com', 'ns1.tld-servers.net', TLD_IP) };
    }
    if (info.ip === TLD_IP) {
      return { packet: referralPacket(info.query, tldZone, tldNs, AUTH_IP) };
    }
    if (info.ip === AUTH_IP) {
      return {
        packet: buildPacket(info.query, {
          flags: authFlags ?? 0x8400,
          answers: authAnswers || [aRR(info.name, '93.184.216.34')],
        }),
      };
    }
    return { error: new Error(`unexpected query to ${info.ip}`) };
  };
}

const PRIVATE_GEO = {
  flag: '🖥️', org: 'Local DNS Server', country: 'Local', city: null, countryCode: null, isp: null,
};

beforeEach(() => {
  udpCalls = [];
  tcpCalls = [];
  udpHandler = () => ({ error: new Error('no UDP handler configured') });
  tcpHandler = () => ({ error: new Error('no TCP handler configured') });
});

// ── Happy path ─────────────────────────────────────────────────────────────

describe('iterativeTrace happy path (ROOT → TLD → AUTH)', () => {
  it('produces the full 5-hop trace with reconstructed hub-and-spoke edges', async () => {
    udpHandler = happyPathRoutes();
    const result = await iterativeTrace('example.com', 'A', '1.1.1.1', CLIENT_IP);

    expect(result.domain).toBe('example.com');
    expect(result.recordType).toBe('A');
    expect(result.status).toBe('NOERROR');
    expect(result.dnssecPresent).toBe(false);
    expect(result.cnameChain).toEqual([]);
    expect(result.authZone).toBe('example.com');
    expect(result.authNs).toBe('ns1.example.com');
    expect(result.hopCount).toBe(5);
    expect(typeof result.timestamp).toBe('number');
    expect(typeof result.totalLatency).toBe('number');
    expect(result.answers).toHaveLength(1);
    expect(result.answers[0]).toMatchObject({
      name: 'example.com', typeNum: 1, typeName: 'A', class: 1, ttl: 300, value: '93.184.216.34',
    });

    expect(result.hops.map((h) => [h.id, h.type, h.step])).toEqual([
      ['client-0', 'CLIENT', 1],
      ['local-0', 'LOCAL', 1],
      ['root-0', 'ROOT', 2],
      ['tld-0', 'TLD', 4],
      ['auth-0', 'AUTH', 6],
    ]);
    expect(result.edges).toEqual([
      { step: 1, from: 'client-0', to: 'local-0', label: 'Query (A) — example.com', type: 'query' },
      { step: 2, from: 'local-0', to: 'root-0', label: 'Query (A) — example.com', type: 'query' },
      { step: 3, from: 'root-0', to: 'local-0', label: 'Referral — .com NS + Glue (127.0.0.20)', type: 'referral' },
      { step: 4, from: 'local-0', to: 'tld-0', label: 'Query (A) — example.com', type: 'query' },
      { step: 5, from: 'tld-0', to: 'local-0', label: 'Referral — .example.com NS + Glue (127.0.0.30)', type: 'referral' },
      { step: 6, from: 'local-0', to: 'auth-0', label: 'Query (A) — example.com', type: 'query' },
      { step: 7, from: 'auth-0', to: 'local-0', label: 'Answer (A) — 93.184.216.34, TTL 300s', type: 'answer' },
      { step: 8, from: 'local-0', to: 'client-0', label: 'Response (A) — 93.184.216.34', type: 'answer' },
    ]);
  });

  it('shapes CLIENT/LOCAL hops (port||53 wart, synthetic LOCAL response) exactly', async () => {
    udpHandler = happyPathRoutes();
    const result = await iterativeTrace('example.com', 'A', '1.1.1.1', CLIENT_IP);
    const [client, local] = result.hops;

    expect(Object.keys(client).sort()).toEqual([
      'attempts', 'cumulativeMs', 'description', 'failureReason', 'geo', 'id', 'ip', 'label',
      'latencyMs', 'parallelQueries', 'port', 'queriedTypes', 'queryDomain', 'queryPacket',
      'resolvedOverTcp', 'response', 'server', 'step', 'type',
    ]);
    expect(client).toMatchObject({
      id: 'client-0', step: 1, type: 'CLIENT', label: 'Stub Resolver',
      server: null, ip: CLIENT_IP, port: 53, latencyMs: 0, cumulativeMs: 0,
      resolvedOverTcp: false, failureReason: null, attempts: null,
      queryPacket: null, response: null,
      geo: { flag: '💻', org: 'Local Machine', country: 'Local', city: null, countryCode: null },
      queryDomain: 'example.com',
      description: 'Initiating iterative trace for example.com [TYPE: A]. Querying configured Recursive Resolver (1.1.1.1).',
      queriedTypes: ['A'], parallelQueries: null,
    });
    // The literal CLIENT geo has no `isp` key (contrast nameserver hops below).
    expect(Object.keys(client.geo).sort()).toEqual(['city', 'country', 'countryCode', 'flag', 'org']);

    expect(local).toMatchObject({
      id: 'local-0', step: 1, type: 'LOCAL', label: 'Recursive Resolver',
      server: 'dns-resolver', ip: '1.1.1.1', port: 53, cumulativeMs: 0,
      resolvedOverTcp: false, failureReason: null, attempts: [], parallelQueries: [],
      geo: { flag: '🖥️', org: 'Recursive Resolver', country: 'Resolver Gateway', city: null, countryCode: null },
      description: 'Stub resolver queried the Recursive Resolver (1.1.1.1) for example.com. No active cached record found. Initiating public iterative lookup.',
    });
    expect(typeof local.latencyMs).toBe('number');
    expect(local.byteLength).toBe(local.response.byteLength);
    expect(Object.keys(local.response).sort()).toEqual([
      'additional', 'ancount', 'answers', 'arcount', 'authority', 'byteLength', 'dnssec', 'flags',
      'id', 'nscount', 'qdcount', 'questions', 'rawFlags', 'rawHex', 'rcode',
    ]);
    expect(local.response).toMatchObject({
      flags: ['QR', 'RD', 'RA'], rcode: 'NOERROR',
    });
    expect(local.response.answers[0]).toMatchObject({ name: 'example.com', typeName: 'A', value: '93.184.216.34', ttl: 300 });
    expect(local.queryPacket).toMatchObject({
      flags: ['RD'], edns: { present: true, udpPayloadSize: 4096, dnssecOk: true },
    });
    expect(local.queryPacket.questions[0]).toMatchObject({ name: 'example.com', typeName: 'A' });
  });

  it('shapes ROOT/TLD/AUTH hops: geo with isp, attempts, parallelQueries, response subset', async () => {
    udpHandler = happyPathRoutes();
    const result = await iterativeTrace('example.com', 'A', '1.1.1.1', CLIENT_IP);
    const [, , root, tld, auth] = result.hops;

    expect(root).toMatchObject({
      id: 'root-0', type: 'ROOT', label: 'Root (.)', server: 'a.root-servers.net', ip: ROOT_IP, port: 53,
      geo: PRIVATE_GEO,
      description: 'Resolver a.root-servers.net (127.0.0.10) returned a referral to nameserver ns1.tld-servers.net for zone .com.',
      queriedTypes: ['A'],
    });
    expect(tld).toMatchObject({
      id: 'tld-0', type: 'TLD', label: 'TLD (.com)', server: 'ns1.tld-servers.net', ip: TLD_IP,
      description: 'Resolver ns1.tld-servers.net (127.0.0.20) returned a referral to nameserver ns1.example.com for zone example.com.',
    });
    expect(auth).toMatchObject({
      id: 'auth-0', type: 'AUTH', label: 'AUTHORITATIVE', server: 'ns1.example.com', ip: AUTH_IP,
      description: 'Server ns1.example.com (127.0.0.30) returned terminal answer. A record: 93.184.216.34.',
    });

    for (const hop of [root, tld, auth]) {
      expect(hop.resolvedOverTcp).toBe(false);
      expect(hop.failureReason).toBeNull();
      expect(hop.queriedTypes).toEqual(['A']);
      expect(hop.attempts).toHaveLength(1);
      expect(hop.attempts[0]).toMatchObject({ protocol: 'UDP', success: true, rcode: 'NOERROR', isTruncated: false });
      expect(typeof hop.attempts[0].byteLength).toBe('number');
      expect(Object.keys(hop.attempts[0].responsePacket)).toEqual(['rawHex']);
      expect(hop.queryPacket.questions[0]).toMatchObject({ name: 'example.com', typeName: 'A' });
      expect(hop.response.rcode).toBe('NOERROR');
      expect(typeof hop.response.rawHex).toBe('string');
      expect(hop.parallelQueries).toHaveLength(1);
      expect(hop.parallelQueries[0]).toMatchObject({ type: 'A', rcode: 'NOERROR' });
      expect(hop.parallelQueries[0].responsePacket.rcode).toBe('NOERROR');
      expect(hop.parallelQueries[0].responsePacket.answers).toBeDefined();
      expect(hop.parallelQueries[0].attempts).toHaveLength(1);
    }
    expect(auth.response.answers[0].value).toBe('93.184.216.34');
    expect(auth.parallelQueries[0].resolvedOverTcp).toBeUndefined();
    expect(auth.parallelQueries[0].failureReason).toBeUndefined();
  });

  it('normalizes queryDomain/type but keeps result.domain verbatim', async () => {
    udpHandler = happyPathRoutes();
    const result = await iterativeTrace('EXAMPLE.com.', 'a', '1.1.1.1', CLIENT_IP);
    expect(result.domain).toBe('EXAMPLE.com.');
    expect(result.recordType).toBe('A');
    expect(result.hops[0].queryDomain).toBe('example.com');
    expect(result.hops[0].description).toContain('for example.com [TYPE: A]');
    expect(udpCalls.map((c) => c.name)).toEqual(['example.com', 'example.com', 'example.com']);
  });

  it('ignores stray packets whose TXID does not match', async () => {
    const base = happyPathRoutes();
    udpHandler = (info) => {
      const routed = base(info);
      if (info.ip !== AUTH_IP) return routed;
      const bogus = Buffer.from(routed.packet);
      bogus.writeUInt16BE(info.txId + 1, 0);
      return { packets: [bogus, routed.packet] };
    };
    const result = await iterativeTrace('example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.status).toBe('NOERROR');
    expect(result.answers[0].value).toBe('93.184.216.34');
  });
});

// ── Terminal answers ───────────────────────────────────────────────────────

describe('iterativeTrace terminal responses', () => {
  it('NXDOMAIN at AUTH: status, description, edges, synthetic LOCAL rcode', async () => {
    udpHandler = happyPathRoutes({
      authFlags: 0x8403,
      authAnswers: [],
    });
    // Authority SOA on the NXDOMAIN response.
    const base = udpHandler;
    udpHandler = (info) => {
      if (info.ip === AUTH_IP) {
        return { packet: buildPacket(info.query, { flags: 0x8403, authority: [soaRR('example.com')] }) };
      }
      return base(info);
    };
    const result = await iterativeTrace('example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.status).toBe('NXDOMAIN');
    expect(result.answers).toEqual([]);
    expect(result.authZone).toBe('example.com');
    expect(result.authNs).toBe('ns1.example.com');
    const auth = result.hops[4];
    expect(auth.description).toBe('Server ns1.example.com (127.0.0.30) returned NXDOMAIN. Domain does not exist.');
    expect(result.edges[6]).toMatchObject({ from: 'auth-0', to: 'local-0', label: 'Answer — NXDOMAIN', type: 'answer' });
    expect(result.edges[7]).toMatchObject({ from: 'local-0', to: 'client-0', label: 'Response — NXDOMAIN', type: 'answer' });
    expect(result.hops[1].response.rcode).toBe('NXDOMAIN');
  });

  it('NODATA (NOERROR, empty answers) at AUTH', async () => {
    const base = happyPathRoutes();
    udpHandler = (info) => {
      if (info.ip === AUTH_IP) {
        return { packet: buildPacket(info.query, { flags: 0x8400, authority: [soaRR('example.com')] }) };
      }
      return base(info);
    };
    const result = await iterativeTrace('example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.status).toBe('NOERROR');
    expect(result.answers).toEqual([]);
    expect(result.hops[4].description).toBe(
      'Server ns1.example.com (127.0.0.30) returned NOERROR with empty answer section (NODATA).'
    );
  });

  it('UDP socket error at ROOT synthesizes SERVFAIL and terminates', async () => {
    udpHandler = (info) => {
      if (info.ip === ROOT_IP) return { error: new Error('socket boom') };
      return { error: new Error(`unexpected query to ${info.ip}`) };
    };
    const result = await iterativeTrace('example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.status).toBe('SERVFAIL');
    expect(result.answers).toEqual([]);
    expect(result.authZone).toBeNull();
    expect(result.authNs).toBeNull();
    expect(result.hopCount).toBe(3);
    const root = result.hops[2];
    expect(root.type).toBe('ROOT');
    expect(root.failureReason).toBe(
      'UDP Query Failed: socket boom. The nameserver did not respond or was unreachable over UDP port 53.'
    );
    expect(root.description).toBe(
      'Server a.root-servers.net (127.0.0.10) returned error response: SERVFAIL.'
    );
    expect(root.attempts).toHaveLength(1);
    expect(root.attempts[0]).toMatchObject({ protocol: 'UDP', success: false, error: 'socket boom', rcode: 'SERVFAIL' });
    expect(Object.keys(root.attempts[0]).sort()).toEqual([
      'error', 'latencyMs', 'protocol', 'queryPacket', 'rcode', 'success',
    ]);
    expect(root.response.byteLength).toBeNull();
    expect(root.parallelQueries[0]).toMatchObject({
      type: 'A', byteLength: 0, rcode: 'SERVFAIL',
      failureReason: 'UDP Query Failed: socket boom. The nameserver did not respond or was unreachable over UDP port 53.',
    });
    expect(result.hops[1].response.rcode).toBe('SERVFAIL');
    expect(result.edges[2]).toMatchObject({ label: 'Referral — . NS', type: 'referral' });
  });

  it('propagates DNSSEC presence from an RRSIG answer', async () => {
    udpHandler = happyPathRoutes({
      authAnswers: [aRR('example.com', '93.184.216.34'), rrsigRR('example.com')],
    });
    const result = await iterativeTrace('example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.dnssecPresent).toBe(true);
    expect(result.hops[4].response.dnssec).toEqual({
      rrsigPresent: true, dnskeyPresent: false, dsPresent: false,
    });
  });
});

// ── Referral without glue ──────────────────────────────────────────────────

describe('iterativeTrace glue-less referrals', () => {
  it('resolves the NS hostname via the recursive resolver (RD=1)', async () => {
    udpHandler = (info) => {
      if (info.ip === ROOT_IP) {
        return { packet: referralPacket(info.query, 'com', 'ns1.tld-servers.net', null) };
      }
      if (info.ip === RESOLVER_IP && info.name === 'ns1.tld-servers.net') {
        return { packet: answerPacket(info.query, [aRR('ns1.tld-servers.net', TLD_IP)], 0x8580) };
      }
      if (info.ip === TLD_IP) {
        return { packet: referralPacket(info.query, 'example.com', 'ns1.example.com', AUTH_IP) };
      }
      if (info.ip === AUTH_IP) {
        return { packet: answerPacket(info.query, [aRR(info.name, '93.184.216.34')]) };
      }
      return { error: new Error(`unexpected query to ${info.ip}`) };
    };
    const result = await iterativeTrace('example.com', 'A', RESOLVER_IP, CLIENT_IP);
    expect(result.status).toBe('NOERROR');
    expect(result.hops[3]).toMatchObject({ type: 'TLD', server: 'ns1.tld-servers.net', ip: TLD_IP });
    const resolverCall = udpCalls.find((c) => c.ip === RESOLVER_IP);
    expect(resolverCall).toMatchObject({ name: 'ns1.tld-servers.net', type: 1, rd: true, port: 53 });
  });

  it('falls back to 1.1.1.1 when the resolver NS lookup fails', async () => {
    udpHandler = (info) => {
      if (info.ip === ROOT_IP) {
        return { packet: referralPacket(info.query, 'com', 'ns1.tld-servers.net', null) };
      }
      if (info.ip === RESOLVER_IP) return { error: new Error('resolver down') };
      if (info.ip === '1.1.1.1' && info.name === 'ns1.tld-servers.net') {
        return { packet: answerPacket(info.query, [aRR('ns1.tld-servers.net', TLD_IP)], 0x8580) };
      }
      if (info.ip === TLD_IP) {
        return { packet: referralPacket(info.query, 'example.com', 'ns1.example.com', AUTH_IP) };
      }
      if (info.ip === AUTH_IP) {
        return { packet: answerPacket(info.query, [aRR(info.name, '93.184.216.34')]) };
      }
      return { error: new Error(`unexpected query to ${info.ip}`) };
    };
    const result = await iterativeTrace('example.com', 'A', RESOLVER_IP, CLIENT_IP);
    expect(result.status).toBe('NOERROR');
    expect(udpCalls.map((c) => c.ip)).toContain('1.1.1.1');
  });

  it('terminates at ROOT (NODATA) when the NS hostname resolves nowhere', async () => {
    udpHandler = (info) => {
      if (info.ip === ROOT_IP) {
        return { packet: referralPacket(info.query, 'com', 'ns1.tld-servers.net', null) };
      }
      return { error: new Error('no route') };
    };
    const result = await iterativeTrace('example.com', 'A', RESOLVER_IP, CLIENT_IP);
    expect(result.status).toBe('NOERROR');
    expect(result.hopCount).toBe(3);
    expect(result.hops[2].description).toBe(
      'Server a.root-servers.net (127.0.0.10) returned NOERROR with empty answer section (NODATA).'
    );
  });
});

// ── TCP failover ───────────────────────────────────────────────────────────

describe('iterativeTrace TCP failover on truncation', () => {
  function truncatedAuthRoutes(tcpResult) {
    const base = happyPathRoutes();
    udpHandler = (info) => {
      if (info.ip === AUTH_IP) {
        return { packet: buildPacket(info.query, { flags: 0x8600 }) }; // QR|AA|TC
      }
      return base(info);
    };
    tcpHandler = tcpResult;
  }

  it('retries over TCP (chunked delivery) and marks resolvedOverTcp', async () => {
    truncatedAuthRoutes((info) => ({
      packet: answerPacket(info.query, [aRR('example.com', '93.184.216.34')]),
      splitAt: 5,
    }));
    const result = await iterativeTrace('example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.status).toBe('NOERROR');
    expect(result.answers[0].value).toBe('93.184.216.34');
    const auth = result.hops[4];
    expect(auth.resolvedOverTcp).toBe(true);
    expect(auth.attempts).toHaveLength(2);
    expect(auth.attempts[0]).toMatchObject({ protocol: 'UDP', success: true, isTruncated: true });
    expect(auth.attempts[1]).toMatchObject({ protocol: 'TCP', success: true, isTruncated: false, rcode: 'NOERROR' });
    expect(auth.parallelQueries[0]).toMatchObject({ resolvedOverTcp: true, rcode: 'NOERROR' });
    expect(tcpCalls).toHaveLength(1);
    expect(tcpCalls[0]).toMatchObject({ ip: AUTH_IP, port: 53, name: 'example.com', type: 1 });
  });

  it('ECONNREFUSED over TCP produces the refused-by-nameserver failureReason', async () => {
    truncatedAuthRoutes(() => {
      const err = new Error(`connect ECONNREFUSED ${AUTH_IP}:53`);
      err.code = 'ECONNREFUSED';
      return { error: err };
    });
    const result = await iterativeTrace('example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.status).toBe('SERVFAIL');
    const auth = result.hops[4];
    expect(auth.resolvedOverTcp).toBe(false);
    expect(auth.failureReason).toBe(
      'TCP Failover Failed: Connection refused by nameserver 127.0.0.30:53 on TCP port 53. The target nameserver may not support TCP resolution, or port 53/TCP is closed.'
    );
    expect(auth.attempts).toHaveLength(2);
    expect(auth.attempts[1]).toMatchObject({ protocol: 'TCP', success: false, rcode: 'SERVFAIL' });
    expect(auth.description).toBe('Server ns1.example.com (127.0.0.30) returned error response: SERVFAIL.');
  });

  it('timeout over TCP produces the timed-out failureReason', async () => {
    truncatedAuthRoutes(() => ({ error: new Error('Timeout querying 127.0.0.30:53 over TCP after 3000ms') }));
    const result = await iterativeTrace('example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.hops[4].failureReason).toBe(
      'TCP Failover Failed: Connection timed out to nameserver 127.0.0.30:53 over TCP port 53. The server failed to respond within 3000ms, possibly due to a firewall blocking TCP traffic.'
    );
  });

  it('other TCP errors produce the reset/closed failureReason', async () => {
    truncatedAuthRoutes(() => ({ error: new Error('read ECONNRESET') }));
    const result = await iterativeTrace('example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.hops[4].failureReason).toBe(
      'TCP Failover Failed: read ECONNRESET. The TCP stream socket was reset or closed prematurely before the query complete.'
    );
  });
});

// ── CNAME handling ─────────────────────────────────────────────────────────

describe('iterativeTrace CNAME following', () => {
  function cnameRoutes({ includeTargetIp }) {
    return (info) => {
      if (info.ip === ROOT_IP) {
        return { packet: referralPacket(info.query, info.name.endsWith('.net') ? 'net' : 'com', 'ns1.tld-servers.net', TLD_IP) };
      }
      if (info.ip === TLD_IP) {
        return { packet: referralPacket(info.query, info.name, 'ns1.example.com', AUTH_IP) };
      }
      if (info.ip === AUTH_IP && info.name === 'www.example.com') {
        const answers = [cnameRR('www.example.com', 'cdn.example.net')];
        if (includeTargetIp) answers.push(aRR('cdn.example.net', '203.0.113.9'));
        return { packet: answerPacket(info.query, answers) };
      }
      if (info.ip === AUTH_IP && info.name === 'cdn.example.net') {
        return { packet: answerPacket(info.query, [aRR('cdn.example.net', '203.0.113.9')]) };
      }
      return { error: new Error(`unexpected query to ${info.ip} for ${info.name}`) };
    };
  }

  it('follows a CNAME without a target IP through a second full iteration', async () => {
    udpHandler = cnameRoutes({ includeTargetIp: false });
    const result = await iterativeTrace('www.example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.status).toBe('NOERROR');
    expect(result.cnameChain).toEqual([{ from: 'www.example.com', to: 'cdn.example.net' }]);
    expect(result.answers[0]).toMatchObject({ name: 'cdn.example.net', typeName: 'A', value: '203.0.113.9' });
    expect(result.hops.map((h) => h.id)).toEqual([
      'client-0', 'local-0', 'root-0', 'tld-0', 'auth-0', 'cname-0',
      'client-1', 'local-1', 'root-1', 'tld-1', 'auth-1',
    ]);
    expect(result.hops[6]).toMatchObject({ label: 'Stub Resolver (1)', queryDomain: 'cdn.example.net' });
    expect(result.hops[1].queryDomain).toBe('www.example.com');
    expect(result.hops[7].queryDomain).toBe('cdn.example.net');

    const cnameHop = result.hops[5];
    expect(Object.keys(cnameHop).sort()).toEqual([
      'cnameFrom', 'cnameTo', 'cumulativeMs', 'description', 'geo', 'id', 'ip', 'label',
      'latencyMs', 'parallelQueries', 'port', 'queriedTypes', 'queryDomain', 'response',
      'server', 'step', 'type',
    ]);
    expect(cnameHop).toMatchObject({
      id: 'cname-0', type: 'CNAME_REDIRECT', label: 'CNAME Redirect',
      server: null, ip: null, port: null, response: null,
      geo: { flag: '🔗', org: 'CNAME Alias' },
      queryDomain: 'www.example.com', cnameFrom: 'www.example.com', cnameTo: 'cdn.example.net',
      description: 'CNAME alias detected: www.example.com points to cdn.example.net. Following redirection.',
      queriedTypes: ['A'], parallelQueries: null,
    });
    expect(result.edges).toEqual(expect.arrayContaining([
      { step: 8, from: 'local-0', to: 'client-0', label: 'Response (CNAME) — cdn.example.net', type: 'answer' },
      { step: 9, from: 'client-0', to: 'cname-0', label: 'CNAME Alias — www.example.com → cdn.example.net', type: 'referral' },
      { step: 10, from: 'cname-0', to: 'client-1', label: 'Resolve cdn.example.net', type: 'query' },
    ]));
  });

  it('records the chain but does not redirect when the target IP is present', async () => {
    udpHandler = cnameRoutes({ includeTargetIp: true });
    const result = await iterativeTrace('www.example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.cnameChain).toEqual([{ from: 'www.example.com', to: 'cdn.example.net' }]);
    expect(result.hopCount).toBe(5);
    expect(result.hops.some((h) => h.type === 'CNAME_REDIRECT')).toBe(false);
    expect(result.answers.map((a) => a.typeName)).toEqual(['CNAME', 'A']);
  });
});

// ── ALL record type ────────────────────────────────────────────────────────

describe('iterativeTrace ALL (parallel queries at AUTH)', () => {
  it('merges parallel AAAA/MX/TXT/NS answers and shapes edges/labels', async () => {
    udpHandler = (info) => {
      if (info.ip === ROOT_IP) return { packet: referralPacket(info.query, 'com', 'ns1.tld-servers.net', TLD_IP) };
      if (info.ip === TLD_IP) return { packet: referralPacket(info.query, 'example.com', 'ns1.example.com', AUTH_IP) };
      if (info.ip === AUTH_IP && info.type === 1) return { packet: answerPacket(info.query, [aRR('example.com', '93.184.216.34')]) };
      if (info.ip === AUTH_IP && info.type === 28) return { packet: answerPacket(info.query, [aaaaRR('example.com', [0x2001, 0x0db8, 0, 0, 0, 0, 0, 1])]) };
      if (info.ip === AUTH_IP && info.type === 15) return { packet: answerPacket(info.query, [mxRR('example.com', 10, 'mail.example.com')]) };
      if (info.ip === AUTH_IP && info.type === 16) return { packet: answerPacket(info.query, [txtRR('example.com', 'hello world')]) };
      if (info.ip === AUTH_IP && info.type === 2) return { packet: answerPacket(info.query, [nsRR('example.com', 'ns1.example.com')]) };
      return { error: new Error(`unexpected query ${info.ip} type ${info.type}`) };
    };
    const result = await iterativeTrace('example.com', 'ALL', '1.1.1.1', CLIENT_IP);
    expect(result.recordType).toBe('ALL');
    expect(result.status).toBe('NOERROR');
    expect(result.answers.map((a) => a.typeName)).toEqual(['A', 'AAAA', 'MX', 'TXT', 'NS']);
    expect(result.answers[1].value).toBe('2001:db8:0:0:0:0:0:1');
    expect(result.answers[2].value).toEqual({ preference: 10, exchange: 'mail.example.com' });
    expect(result.answers[3].value).toBe('hello world');

    const auth = result.hops[4];
    expect(auth.queriedTypes).toEqual(['A', 'AAAA', 'MX', 'TXT', 'NS']);
    expect(auth.parallelQueries.map((q) => q.type)).toEqual(['A', 'AAAA', 'MX', 'TXT', 'NS']);
    expect(auth.description).toBe(
      'Server ns1.example.com (127.0.0.30) returned terminal answer. A record: 93.184.216.34. Plus parallel queries resolved.'
    );
    // Referral hops downgrade ALL to A.
    expect(result.hops[2].queriedTypes).toEqual(['A']);
    expect(result.hops[3].queriedTypes).toEqual(['A']);
    expect(result.edges[5]).toMatchObject({ label: 'Query (ALL) — example.com', type: 'query' });
    expect(result.edges[6]).toMatchObject({
      label: 'Answer (A, AAAA, MX, TXT, NS) — 5 records resolved', type: 'answer',
    });
    expect(result.edges[7]).toMatchObject({
      label: 'Response (A, AAAA, MX, TXT, NS) — 5 records', type: 'answer',
    });
  });

  it('a failed parallel type contributes a SERVFAIL entry and no answers', async () => {
    udpHandler = (info) => {
      if (info.ip === ROOT_IP) return { packet: referralPacket(info.query, 'com', 'ns1.tld-servers.net', TLD_IP) };
      if (info.ip === TLD_IP) return { packet: referralPacket(info.query, 'example.com', 'ns1.example.com', AUTH_IP) };
      if (info.ip === AUTH_IP && info.type === 16) return { error: new Error('txt boom') };
      if (info.ip === AUTH_IP && info.type === 1) return { packet: answerPacket(info.query, [aRR('example.com', '93.184.216.34')]) };
      if (info.ip === AUTH_IP && info.type === 28) return { packet: answerPacket(info.query, [aaaaRR('example.com', [0x2001, 0x0db8, 0, 0, 0, 0, 0, 1])]) };
      if (info.ip === AUTH_IP && info.type === 15) return { packet: answerPacket(info.query, [mxRR('example.com', 10, 'mail.example.com')]) };
      if (info.ip === AUTH_IP && info.type === 2) return { packet: answerPacket(info.query, [nsRR('example.com', 'ns1.example.com')]) };
      return { error: new Error(`unexpected query ${info.ip} type ${info.type}`) };
    };
    const result = await iterativeTrace('example.com', 'ALL', '1.1.1.1', CLIENT_IP);
    expect(result.answers.map((a) => a.typeName)).toEqual(['A', 'AAAA', 'MX', 'NS']);
    const auth = result.hops[4];
    expect(auth.parallelQueries.map((q) => q.type)).toEqual(['A', 'AAAA', 'MX', 'TXT', 'NS']);
    expect(auth.parallelQueries[3]).toMatchObject({
      type: 'TXT', rcode: 'SERVFAIL', byteLength: 0,
      failureReason: 'UDP Query Failed: txt boom. The nameserver did not respond or was unreachable over UDP port 53.',
    });
    expect(auth.parallelQueries[3].attempts[0]).toMatchObject({ protocol: 'UDP', success: false, error: 'txt boom' });
  });
});

// ── Chained CNAMEs and ALL terminal branches ───────────────────────────────

describe('iterativeTrace chained CNAMEs', () => {
  function chainRoutes(cnameMap, finalIps) {
    return (info) => {
      if (info.ip === ROOT_IP) {
        return { packet: referralPacket(info.query, info.name.endsWith('.net') ? 'net' : 'com', 'ns1.tld-servers.net', TLD_IP) };
      }
      if (info.ip === TLD_IP) {
        return { packet: referralPacket(info.query, info.name, 'ns1.example.com', AUTH_IP) };
      }
      if (info.ip === AUTH_IP && cnameMap[info.name]) {
        return { packet: answerPacket(info.query, [cnameRR(info.name, cnameMap[info.name])]) };
      }
      if (info.ip === AUTH_IP && finalIps[info.name]) {
        return { packet: answerPacket(info.query, [aRR(info.name, finalIps[info.name])]) };
      }
      return { error: new Error(`unexpected query to ${info.ip} for ${info.name}`) };
    };
  }

  it('follows two chained CNAMEs through three segments', async () => {
    udpHandler = chainRoutes(
      { 'www.example.com': 'cdn1.example.net', 'cdn1.example.net': 'cdn2.example.net' },
      { 'cdn2.example.net': '203.0.113.10' }
    );
    const result = await iterativeTrace('www.example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.cnameChain).toEqual([
      { from: 'www.example.com', to: 'cdn1.example.net' },
      { from: 'cdn1.example.net', to: 'cdn2.example.net' },
    ]);
    expect(result.answers[0]).toMatchObject({ name: 'cdn2.example.net', typeName: 'A', value: '203.0.113.10' });
    expect(result.hops.map((h) => h.id)).toEqual([
      'client-0', 'local-0', 'root-0', 'tld-0', 'auth-0', 'cname-0',
      'client-1', 'local-1', 'root-1', 'tld-1', 'auth-1', 'cname-1',
      'client-2', 'local-2', 'root-2', 'tld-2', 'auth-2',
    ]);
    expect(result.hops[12]).toMatchObject({ label: 'Stub Resolver (2)', queryDomain: 'cdn2.example.net' });
    expect(result.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: 'client-1', to: 'cname-1', label: 'CNAME Alias — cdn1.example.net → cdn2.example.net' }),
    ]));
  });

  it('stops at maxDepth chained CNAMEs with the last CNAME as final answer', async () => {
    const cnameMap = {
      'a0.example.com': 'a1.example.com',
      'a1.example.com': 'a2.example.com',
      'a2.example.com': 'a3.example.com',
      'a3.example.com': 'a4.example.com',
    };
    udpHandler = chainRoutes(cnameMap, { 'a4.example.com': '203.0.113.11' });
    const result = await iterativeTrace('a0.example.com', 'A', '1.1.1.1', CLIENT_IP);
    expect(result.cnameChain).toHaveLength(4);
    expect(result.hops).toHaveLength(24);
    expect(result.hops[23]).toMatchObject({ id: 'cname-3', type: 'CNAME_REDIRECT' });
    expect(result.hops.some((h) => h.id === 'client-4')).toBe(false);
    expect(result.status).toBe('NOERROR');
    expect(result.answers[0]).toMatchObject({ name: 'a3.example.com', typeName: 'CNAME', value: 'a4.example.com' });
  });
});

describe('iterativeTrace ALL terminal branches', () => {
  it('ALL + NXDOMAIN skips parallel queries', async () => {
    const base = happyPathRoutes();
    udpHandler = (info) => {
      if (info.ip === AUTH_IP) {
        return { packet: buildPacket(info.query, { flags: 0x8403, authority: [soaRR('example.com')] }) };
      }
      return base(info);
    };
    const result = await iterativeTrace('example.com', 'ALL', '1.1.1.1', CLIENT_IP);
    expect(result.status).toBe('NXDOMAIN');
    expect(result.answers).toEqual([]);
    const auth = result.hops[4];
    expect(auth.parallelQueries).toHaveLength(1);
    expect(auth.parallelQueries[0].type).toBe('A');
    expect(auth.queriedTypes).toEqual(['A', 'AAAA', 'MX', 'TXT', 'NS']);
    expect(udpCalls.filter((c) => c.ip === AUTH_IP)).toHaveLength(1);
  });

  it('ALL + CNAME skips parallel queries on the CNAME segment only', async () => {
    udpHandler = (info) => {
      if (info.ip === ROOT_IP) {
        return { packet: referralPacket(info.query, info.name.endsWith('.net') ? 'net' : 'com', 'ns1.tld-servers.net', TLD_IP) };
      }
      if (info.ip === TLD_IP) {
        return { packet: referralPacket(info.query, info.name, 'ns1.example.com', AUTH_IP) };
      }
      if (info.ip === AUTH_IP && info.name === 'www.example.com' && info.type === 1) {
        return { packet: answerPacket(info.query, [cnameRR('www.example.com', 'cdn.example.net')]) };
      }
      if (info.ip === AUTH_IP && info.name === 'cdn.example.net' && info.type === 1) {
        return { packet: answerPacket(info.query, [aRR('cdn.example.net', '203.0.113.9')]) };
      }
      if (info.ip === AUTH_IP && info.type === 28) return { packet: answerPacket(info.query, [aaaaRR(info.name, [0x2001, 0x0db8, 0, 0, 0, 0, 0, 1])]) };
      if (info.ip === AUTH_IP && info.type === 15) return { packet: answerPacket(info.query, [mxRR(info.name, 10, 'mail.example.net')]) };
      if (info.ip === AUTH_IP && info.type === 16) return { packet: answerPacket(info.query, [txtRR(info.name, 'hello world')]) };
      if (info.ip === AUTH_IP && info.type === 2) return { packet: answerPacket(info.query, [nsRR(info.name, 'ns1.example.com')]) };
      return { error: new Error(`unexpected query ${info.ip} ${info.name} type ${info.type}`) };
    };
    const result = await iterativeTrace('www.example.com', 'ALL', '1.1.1.1', CLIENT_IP);
    expect(result.cnameChain).toEqual([{ from: 'www.example.com', to: 'cdn.example.net' }]);
    const firstAuth = result.hops[4];
    expect(firstAuth.parallelQueries).toHaveLength(1);
    expect(firstAuth.queriedTypes).toEqual(['A', 'AAAA', 'MX', 'TXT', 'NS']);
    expect(udpCalls.some((c) => c.name === 'www.example.com' && c.type !== 1)).toBe(false);
    const lastAuth = result.hops[result.hops.length - 1];
    expect(lastAuth.parallelQueries.map((q) => q.type)).toEqual(['A', 'AAAA', 'MX', 'TXT', 'NS']);
    expect(result.answers.map((a) => a.typeName)).toEqual(['A', 'AAAA', 'MX', 'TXT', 'NS']);
  });
});

// ── Benchmark ──────────────────────────────────────────────────────────────

describe('benchmarkResolvers', () => {
  it('queries both resolvers in parallel and uppercases the type', async () => {
    udpHandler = (info) => {
      if (info.ip === '1.1.1.1') return { packet: answerPacket(info.query, [mxRR('example.com', 10, 'mail.example.com')], 0x8580) };
      if (info.ip === '8.8.8.8') return { packet: answerPacket(info.query, [mxRR('example.com', 20, 'mail2.example.com')], 0x8580) };
      return { error: new Error(`unexpected query to ${info.ip}`) };
    };
    const result = await benchmarkResolvers('example.com', 'mx');
    expect(result.domain).toBe('example.com');
    expect(result.recordType).toBe('MX');
    expect(result.cloudflare).toMatchObject({
      resolver: 'Cloudflare', ip: '1.1.1.1', rcode: 'NOERROR', answerCount: 1,
    });
    expect(result.cloudflare.answers[0].value).toEqual({ preference: 10, exchange: 'mail.example.com' });
    expect(result.google).toMatchObject({
      resolver: 'Google', ip: '8.8.8.8', rcode: 'NOERROR', answerCount: 1,
    });
    expect(result.google.answers[0].value).toEqual({ preference: 20, exchange: 'mail2.example.com' });
    expect(typeof result.cloudflare.latencyMs).toBe('number');
    expect(Object.keys(result.cloudflare).sort()).toEqual([
      'answerCount', 'answers', 'ip', 'latencyMs', 'rcode', 'resolver',
    ]);
    expect(udpCalls.map((c) => c.type)).toEqual(expect.arrayContaining([15]));
    // Benchmark queries ask for recursion, without DNSSEC.
    expect(udpCalls[0]).toMatchObject({ rd: true });
  });

  it('UDP failures surface as SERVFAIL results with no error key', async () => {
    udpHandler = () => ({ error: new Error('unreachable') });
    const result = await benchmarkResolvers('example.com', 'A');
    expect(result.cloudflare).toMatchObject({ rcode: 'SERVFAIL', answerCount: 0, answers: [] });
    expect(result.google).toMatchObject({ rcode: 'SERVFAIL', answerCount: 0, answers: [] });
    expect('error' in result.cloudflare).toBe(false);
  });

  it('total failures (query build throws) surface as TIMEOUT with error', async () => {
    // Many labels (a single 600-char label would merely truncate to 63):
    // the 512-byte query buffer overflows inside buildDnsQuery.
    const longDomain = `${Array.from({ length: 60 }, () => 'a'.repeat(10)).join('.')}.com`;
    const result = await benchmarkResolvers(longDomain, 'A');
    expect(result.cloudflare.rcode).toBe('TIMEOUT');
    expect(result.google.rcode).toBe('TIMEOUT');
    expect(result.cloudflare.answerCount).toBe(0);
    expect(typeof result.cloudflare.error).toBe('string');
    expect(result.cloudflare.error.length).toBeGreaterThan(0);
  });
});

// ── Failure propagation ────────────────────────────────────────────────────

describe('iterativeTrace failure propagation', () => {
  it('rejects with a SERVFAIL-prefixed error when the hop itself throws', async () => {
    const longDomain = `${Array.from({ length: 60 }, () => 'a'.repeat(10)).join('.')}.com`;
    await expect(
      iterativeTrace(longDomain, 'A', '1.1.1.1', CLIENT_IP)
    ).rejects.toThrow('SERVFAIL: resolver query failed:');
  });
});

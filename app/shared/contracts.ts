/**
 * Shared wire contracts (spec #14 Q11/Q22/Q31).
 *
 * One type-only module imported by both the frontend and server
 * tsconfigs. Phase 0 proved both projects can consume it; Phase 1
 * photographed the server protocol core shapes (packet, question,
 * record, OPT/EDNS, DNSSEC summary) against the dns-protocol goldens,
 * warts included. Phase 2 added the distinct GeoIP lookup result;
 * Phase 3 photographs the trace hop union and packet variants
 * against the dns-iterative fixtures, warts included. No TS enums:
 * literal unions only. `ALL` is an HTTP/frontend pseudo-type and
 * never a wire type.
 */

/** Record types accepted over HTTP (includes the `ALL` pseudo-type). */
export type HttpRecordTypeName =
  | 'A'
  | 'AAAA'
  | 'MX'
  | 'TXT'
  | 'NS'
  | 'CNAME'
  | 'SOA'
  | 'PTR'
  | 'SRV'
  | 'ALL';

/** Record types that can appear on the wire (`ALL` excluded). */
export type WireRecordTypeName = Exclude<HttpRecordTypeName, 'ALL'>;

/** Trace hop kinds emitted by the iterative engine / cache-hit path. */
export type HopType = 'CLIENT' | 'LOCAL' | 'ROOT' | 'TLD' | 'AUTH' | 'CNAME_REDIRECT';

/** MX RDATA value (dns-parser parseRdata). */
export interface MxValue {
  preference: number;
  exchange: string;
}

/** SOA RDATA value. The parser returns partial shapes ({}, {mname})
 * for truncated RDATA — photographed as-is, see Phase 1. */
export interface SoaValue {
  mname?: string;
  rname?: string;
  serial?: number;
  refresh?: number;
  retry?: number;
  expire?: number;
  minimum?: number;
}

/** SRV RDATA value; parser returns null when RDATA is too short. */
export interface SrvValue {
  priority: number;
  weight: number;
  port: number;
  target: string;
}

/** DS RDATA value; parser returns null when RDATA is too short. */
export interface DsValue {
  keyTag: number;
  algorithm: number;
  algorithmName: string;
  digestType: number;
  digestTypeName: string;
  digest: string;
}

/** DNSKEY RDATA value; parser returns null when RDATA is too short. */
export interface DnskeyValue {
  flags: number;
  protocol: number;
  algorithm: number;
  algorithmName: string;
  isZoneKey: boolean;
  isSep: boolean;
  keyLength: number;
}

/** RRSIG RDATA value; parser returns null when RDATA is too short. */
export interface RrsigValue {
  typeCovered: string;
  algorithm: number;
  algorithmName: string;
  labels: number;
  origTtl: number;
  expiration: number;
  expirationDate: string;
  inception: number;
  inceptionDate: string;
  keyTag: number;
  signerName: string;
}

/**
 * Human-readable RDATA value for a resource record. Strings cover
 * A/AAAA/NS/CNAME/PTR/TXT, the OPT summary string and the parser's
 * sentinel/default strings (e.g. "0 bytes of type 99"); null is the
 * parser's too-short return for SRV/DS/DNSKEY/RRSIG/MX.
 */
export type ResourceRecordValue =
  | string
  | MxValue
  | SoaValue
  | SrvValue
  | DsValue
  | DnskeyValue
  | RrsigValue
  | null;

/** EDNS Client Subnet (ECS) OPT option value (option code 8). */
export interface EcsOptionValue {
  family: number;
  sourceMask: number;
  scopeMask: number;
  address: string;
}

/** One EDNS0 OPT option; unknown options carry a space-joined hex string. */
export interface OptOption {
  code: number;
  name: string;
  value: string | EcsOptionValue;
}

/** Parsed OPT pseudo-record details (EDNS0 header fields + options). */
export interface OptDetails {
  udpPayloadSize: number;
  extendedRcode: number;
  version: number;
  dnssecOk: boolean;
  options: OptOption[];
}

/** A parsed resource record (dns-parser parseDnsPacket sections). */
export interface ResourceRecord {
  name: string;
  typeNum: number;
  typeName: string;
  class: number;
  ttl: number;
  value: ResourceRecordValue;
  startOffset?: number;
  endOffset?: number;
  isOpt?: boolean;
  optDetails?: OptDetails;
}

/** One parsed question-section entry. */
export interface ParsedQuestion {
  name: string;
  type: number;
  typeName: string;
  class: number;
  startOffset: number;
  endOffset: number;
}

/** Header flag names in wire order (QR/AA/TC/RD/RA/AD/CD). */
export type DnsFlagName = 'QR' | 'AA' | 'TC' | 'RD' | 'RA' | 'AD' | 'CD';

/** DNSSEC record-presence summary over all answer sections. */
export interface DnssecSummary {
  rrsigPresent: boolean;
  dnskeyPresent: boolean;
  dsPresent: boolean;
}

/**
 * EDNS presence on a parsed query. The absent shape is exactly
 * `{ present: false }` (no size/DO fields) — photographed as-is.
 */
export type EdnsInfo =
  | { present: false }
  | { present: true; udpPayloadSize: number; dnssecOk: boolean };

/** Unified packet decoded by parseDnsPacket (queries and responses). */
export interface DnsPacket {
  id: number;
  rawFlags: number;
  flags: DnsFlagName[];
  opcode: number;
  rcode: number;
  qdcount: number;
  ancount: number;
  nscount: number;
  arcount: number;
  questions: ParsedQuestion[];
  answers: ResourceRecord[];
  authority: ResourceRecord[];
  additional: ResourceRecord[];
  rawHex: string;
}

/**
 * Backward-compatible query shape from parseQuery. Wart photographed:
 * `header.flags` is the raw 16-bit flags number, while the top-level
 * `flags` is the decoded flag-name array.
 */
export interface ParsedQuery {
  header: { id: number; flags: number; qdcount: number };
  id: number;
  flags: DnsFlagName[];
  rawFlags: number;
  opcode: number;
  rcode: number;
  qdcount: number;
  ancount: number;
  nscount: number;
  arcount: number;
  questions: ParsedQuestion[];
  rawHex: string;
  edns: EdnsInfo;
}

/**
 * Backward-compatible response shape from parseDnsResponse. Wart
 * photographed: `opcode`/`rcode` are names (with numeric fallbacks
 * like `OPCODE3`/`RCODE9`), while `opcodeNum`/`rcodeNum` are numbers.
 */
export interface ParsedDnsResponse {
  id: number;
  flags: DnsFlagName[];
  rawFlags: number;
  opcode: string;
  opcodeNum: number;
  rcode: string;
  rcodeNum: number;
  qdcount: number;
  ancount: number;
  nscount: number;
  arcount: number;
  isAuthoritative: boolean;
  isTruncated: boolean;
  isRecursionAvail: boolean;
  questions: ParsedQuestion[];
  answers: ResourceRecord[];
  authority: ResourceRecord[];
  additional: ResourceRecord[];
  dnssec: DnssecSummary;
  dnssecPresent: boolean;
  rawHex: string;
}

/**
 * GeoIP display shape attached to hops by literal construction
 * (CLIENT/LOCAL hops in the engine and both cache-hit hops). The
 * full lookup result returned by geoip-service is GeoIpResult
 * below (it additionally carries `isp`); nameserver hops attach
 * that full result directly — photographed in Phase 3.
 */
export interface HopGeo {
  flag: string;
  org: string;
  country: string;
  city: string | null;
  countryCode: string | null;
}

/**
 * Full result of a geoip-service `lookupGeoIp` call (ip-api.com
 * first, local MMDB fallback, private-IP placeholders),
 * photographed in Phase 2 against geoip-service fixtures.
 */
export interface GeoIpResult {
  flag: string;
  org: string;
  country: string;
  city: string | null;
  countryCode: string | null;
  isp: string | null;
}

/** Geo attached to a CNAME_REDIRECT hop: only flag + org, nothing else. */
export interface CnameHopGeo {
  flag: string;
  org: string;
}

/**
 * Hop response packet subset built by buildHop (and mirrored by the
 * synthetic LOCAL response in the engine): no opcode/rcodeNum/
 * isAuthoritative/isTruncated/isRecursionAvail/dnssecPresent —
 * those exist only on the full ParsedDnsResponse.
 */
export interface HopResponsePacket {
  id: number;
  rawFlags: number;
  flags: DnsFlagName[];
  qdcount: number;
  ancount: number;
  nscount: number;
  arcount: number;
  questions: ParsedQuestion[];
  rcode: string;
  answers: ResourceRecord[];
  authority: ResourceRecord[];
  additional: ResourceRecord[];
  dnssec: DnssecSummary;
  rawHex: string;
  byteLength: number | null;
}

/** Attempt response packet: a bare rawHex wrapper, nothing more. */
export interface AttemptResponsePacket {
  rawHex: string;
}

/** One successful UDP/TCP attempt recorded by performHop. */
export interface HopAttemptSuccess {
  protocol: 'UDP' | 'TCP';
  success: true;
  latencyMs: number;
  byteLength: number;
  rcode: string;
  isTruncated: boolean;
  queryPacket: ParsedQuery | null;
  responsePacket: AttemptResponsePacket;
}

/** One failed UDP/TCP attempt recorded by performHop (no byteLength/responsePacket keys). */
export interface HopAttemptFailure {
  protocol: 'UDP' | 'TCP';
  success: false;
  latencyMs: number;
  error: string;
  rcode: string;
  queryPacket: ParsedQuery | null;
}

export type HopAttempt = HopAttemptSuccess | HopAttemptFailure;

/**
 * One parallel query inside an engine hop. `resolvedOverTcp` and
 * `failureReason` are present-but-undefined on the UDP-success path
 * (the keys exist in-process; JSON serialization drops them).
 * `responsePacket` is the full ParsedDnsResponse here — unlike the
 * bare-{rawHex} attempt packet and the cache-hit subsets below.
 */
export interface EngineParallelQuery {
  // Wire type only: the engine maps an ALL request to 'A' here and
  // never emits the ALL pseudo-type as a parallel query type.
  type: WireRecordTypeName;
  latencyMs: number;
  byteLength: number;
  rcode: string;
  queryPacket: ParsedQuery | null;
  responsePacket: ParsedDnsResponse | null;
  resolvedOverTcp: boolean | undefined;
  failureReason: string | undefined;
  attempts: HopAttempt[];
}

/** The ALL-type rejected-parallel-query variant (carries `error`, null packets/attempts). */
export interface EngineParallelQueryTimeout {
  type: WireRecordTypeName;
  latencyMs: number;
  byteLength: number;
  rcode: string;
  error: string;
  queryPacket: null;
  responsePacket: null;
  resolvedOverTcp: boolean;
  failureReason: string;
  attempts: null;
}

export type ParallelQuery = EngineParallelQuery | EngineParallelQueryTimeout;

/** Cache-hit LOCAL hop query packet subset (app.js, Phase 4 conversion). */
export interface CacheHitLocalQueryPacket {
  id: number;
  flags: DnsFlagName[];
  rawFlags: number;
  opcode: number;
  rcode: number;
  qdcount: number;
  questions: ParsedQuestion[];
  rawHex: string;
}

/** Cache-hit LOCAL hop response packet subset (fuller than HopResponsePacket). */
export interface CacheHitLocalResponsePacket {
  id: number;
  flags: DnsFlagName[];
  rawFlags: number;
  opcode: string;
  opcodeNum: number;
  rcode: string;
  rcodeNum: number;
  qdcount: number;
  ancount: number;
  nscount: number;
  arcount: number;
  questions: ParsedQuestion[];
  answers: ResourceRecord[];
  authority: ResourceRecord[];
  additional: ResourceRecord[];
  dnssec: DnssecSummary;
  dnssecPresent: boolean;
  rawHex: string;
  byteLength: number;
}

/** Cache-hit parallel query packet subset (smaller than the LOCAL top-level subset). */
export interface CacheHitParallelQueryPacket {
  id: number;
  flags: DnsFlagName[];
  rawFlags: number;
  questions: ParsedQuestion[];
  rawHex: string;
}

/** Cache-hit parallel response packet subset. */
export interface CacheHitParallelResponsePacket {
  id: number;
  flags: DnsFlagName[];
  rawFlags: number;
  rcode: string;
  answers: ResourceRecord[];
  questions: ParsedQuestion[];
  authority: ResourceRecord[];
  additional: ResourceRecord[];
  dnssec: DnssecSummary;
  dnssecPresent: boolean;
  rawHex: string;
}

/** One parallel query inside a cache-hit LOCAL hop. */
export interface CacheHitParallelQuery {
  type: HttpRecordTypeName;
  latencyMs: number;
  byteLength: number;
  rcode: string;
  queryPacket: CacheHitParallelQueryPacket;
  responsePacket: CacheHitParallelResponsePacket;
  resolvedOverTcp: boolean;
  failureReason: string | null;
  attempts: HopAttempt[];
}

/**
 * A hop built by buildHop in the engine (CLIENT/LOCAL/ROOT/TLD/AUTH).
 * Warts photographed: `port` is `port || 53` (a null CLIENT port
 * becomes 53), `attempts`/`queryPacket`/`response` default to null,
 * and only the LOCAL hop gains a top-level `byteLength` (assigned
 * after construction when its synthetic response is attached).
 */
export interface BuiltHop {
  id: string;
  step: number;
  type: Exclude<HopType, 'CNAME_REDIRECT'>;
  label: string;
  server: string | null;
  ip: string | null;
  port: number;
  latencyMs: number;
  cumulativeMs: number;
  resolvedOverTcp: boolean;
  failureReason: string | null;
  attempts: HopAttempt[] | null;
  description: string;
  geo: HopGeo | GeoIpResult;
  queryDomain: string | null;
  queriedTypes: HttpRecordTypeName[];
  parallelQueries: ParallelQuery[] | null;
  queryPacket: ParsedQuery | null;
  response: HopResponsePacket | null;
  byteLength?: number;
}

/**
 * The manually constructed CNAME_REDIRECT hop: no resolvedOverTcp/
 * failureReason/attempts/queryPacket keys at all, a two-field geo,
 * and cnameFrom/cnameTo carrying the alias pair.
 */
export interface CnameRedirectHop {
  id: string;
  step: number;
  type: 'CNAME_REDIRECT';
  label: string;
  server: null;
  ip: null;
  port: null;
  latencyMs: number;
  cumulativeMs: number;
  description: string;
  geo: CnameHopGeo;
  queryDomain: string;
  cnameFrom: string;
  cnameTo: string;
  response: null;
  queriedTypes: HttpRecordTypeName[];
  parallelQueries: null;
}

/** Engine hops (non-cache-hit traces): built hops plus CNAME redirects. */
export type EngineHop = BuiltHop | CnameRedirectHop;

/** Cache-hit CLIENT hop (app.js): literal shape with parsed:null and no packet fields. */
export interface CacheHitClientHop {
  id: string;
  step: number;
  type: 'CLIENT';
  label: string;
  server: null;
  ip: string;
  port: null;
  latencyMs: number;
  cumulativeMs: number;
  parsed: null;
  geo: HopGeo;
  queryDomain: string;
  description: string;
  queriedTypes: HttpRecordTypeName[];
  parallelQueries: null;
}

/** Cache-hit LOCAL hop (app.js): literal shape with packet subsets and top-level byteLength. */
export interface CacheHitLocalHop {
  id: string;
  step: number;
  type: 'LOCAL';
  label: string;
  server: string;
  ip: string;
  port: number;
  latencyMs: number;
  cumulativeMs: number;
  queryPacket: CacheHitLocalQueryPacket;
  response: CacheHitLocalResponsePacket;
  geo: HopGeo;
  queryDomain: string;
  description: string;
  byteLength: number;
  queriedTypes: HttpRecordTypeName[];
  parallelQueries: CacheHitParallelQuery[];
}

/** One trace hop (engine or cache-hit variants). */
export type TraceHop = EngineHop | CacheHitClientHop | CacheHitLocalHop;

export interface TraceEdge {
  step: number;
  from: string;
  to: string;
  label: string;
  type: 'query' | 'answer' | 'referral';
}

/** One CNAME alias step in a trace's cnameChain. */
export interface CnameChainEntry {
  from: string;
  to: string;
}

/** Full iterative trace served from POST /api/dns/trace (non-cache-hit). */
export interface TraceResult {
  domain: string;
  recordType: HttpRecordTypeName;
  status: string;
  totalLatency: number;
  dnssecPresent: boolean;
  answers: ResourceRecord[];
  cnameChain: CnameChainEntry[];
  authZone: string | null;
  authNs: string | null;
  hopCount: number;
  hops: EngineHop[];
  edges: TraceEdge[];
  timestamp: number;
  isCacheHit?: boolean;
}

export type AnyTraceResult = TraceResult | CacheHitTraceResult;

/** Cache-hit trace served from POST /api/dns/trace with bypassCache:false. */
export interface CacheHitTraceResult {
  domain: string;
  recordType: HttpRecordTypeName;
  status: string;
  totalLatency: 0;
  dnssecPresent: boolean;
  answers: ResourceRecord[];
  cnameChain: CnameChainEntry[];
  authZone: null;
  authNs: null;
  hopCount: 2;
  hops: (CacheHitClientHop | CacheHitLocalHop)[];
  edges: TraceEdge[];
  timestamp: number;
  isCacheHit: true;
}

/** One resolver's benchmark measurement (successful performHop). */
export interface BenchmarkResolverSuccess {
  resolver: string;
  ip: string;
  latencyMs: number;
  rcode: string;
  answerCount: number;
  answers: ResourceRecord[];
}

/** One resolver's benchmark measurement when performHop itself throws. */
export interface BenchmarkResolverTimeout {
  resolver: string;
  ip: string;
  latencyMs: number;
  rcode: string;
  answerCount: number;
  answers: ResourceRecord[];
  error: string;
}

export type BenchmarkResolverResult = BenchmarkResolverSuccess | BenchmarkResolverTimeout;

/**
 * One active entry served by GET /api/dns/cache (the dns-cache
 * getAllActive projection): `type` is the normalized cache-key
 * segment (a plain string), ttlRemaining is recomputed server-side
 * at serve time and then counted down again by the drawer client.
 */
export interface CacheActiveEntry {
  domain: string;
  type: string;
  answers: ResourceRecord[];
  originalTtl: number;
  expiresAt: number;
  ttlRemaining: number;
  status: string;
}

/** Benchmark result served from POST /api/dns/benchmark. */
export interface BenchmarkResult {
  cloudflare: BenchmarkResolverResult;
  google: BenchmarkResolverResult;
  domain: string;
  recordType: HttpRecordTypeName;
}

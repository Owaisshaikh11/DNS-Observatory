/**
 * Shared wire contracts — STUB (Phase 0, spec #14 Q11/Q22/Q31).
 *
 * One type-only module imported by both the frontend and server
 * tsconfigs. Phase 0 proves both projects can consume it; later
 * phases photograph the exact wire/consumption shapes against the
 * characterization fixtures (parser/writer records here, trace hops
 * and GeoIP shapes in Phases 1–3), warts included. No TS enums:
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

/** MX RDATA value (dns-parser.js parseRdata). */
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

/** A parsed resource record (dns-parser.js parseDnsPacket sections). */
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
  optDetails?: {
    udpPayloadSize: number;
    extendedRcode: number;
    version: number;
    dnssecOk: boolean;
    options: Array<{ code: number; name: string; value: string | { family: number; sourceMask: number; scopeMask: number; address: string } }>;
  };
}

/**
 * GeoIP display shape attached to hops. Stub: the cache-hit hops use
 * this single display shape; the distinct per-source GeoIP shapes
 * (local machine / cached resolver / MMDB / ip-api fallback) are
 * photographed in Phase 2 against geoip-service fixtures.
 */
export interface HopGeo {
  flag: string;
  org: string;
  country: string;
  city: string | null;
  countryCode: string | null;
}

/** One parallel query inside a hop (cache-hit shape proven in app.js;
 * Phase 3 expands against dns-iterative fixtures). */
export interface ParallelQuery {
  type: HttpRecordTypeName;
  latencyMs: number;
  byteLength?: number;
  rcode: string;
  queryPacket?: unknown;
  responsePacket?: unknown;
  resolvedOverTcp: boolean;
  failureReason: string | null;
  attempts: unknown[];
}

/** One trace hop. Stub: fields proven by the cache-hit hops in
 * app/server/app.js (including parsed:null on CLIENT and
 * queryPacket/response on LOCAL); Phase 1/3 expand against
 * dns-iterative fixtures. Packet sub-shapes stay unknown until then. */
export interface TraceHop {
  id: string;
  step: number;
  type: HopType;
  label?: string | null;
  server: string | null;
  ip: string | null;
  port: number | null;
  latencyMs: number;
  cumulativeMs: number;
  parsed?: unknown;
  queryPacket?: unknown;
  response?: unknown;
  geo: HopGeo;
  queryDomain: string;
  description?: string;
  queriedTypes?: HttpRecordTypeName[];
  parallelQueries?: ParallelQuery[] | null;
  byteLength?: number;
}

export interface TraceEdge {
  step: number;
  from: string;
  to: string;
  label: string;
  type: 'query' | 'answer';
}

/** Full iterative trace served from POST /api/dns/trace (non-cache-hit). */
export interface TraceResult {
  domain: string;
  recordType: HttpRecordTypeName;
  status: string;
  totalLatency: number;
  dnssecPresent: boolean;
  answers: ResourceRecord[];
  cnameChain: unknown[];
  authZone: string | null;
  authNs: string | null;
  hopCount: number;
  hops: TraceHop[];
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
  cnameChain: unknown[];
  authZone: null;
  authNs: null;
  hopCount: 2;
  hops: TraceHop[];
  edges: TraceEdge[];
  timestamp: number;
  isCacheHit: true;
}

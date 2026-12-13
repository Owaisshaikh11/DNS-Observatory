/**
 * Shared trace/benchmark/packet fixtures for the frontend store, hook,
 * and component characterization tests (Phases 6–7, #25/#26). Shapes
 * follow the shared contracts (`AnyTraceResult`, `BenchmarkResult`,
 * hop variants) in app/shared/contracts.ts.
 */
import type {
  BenchmarkResult,
  BuiltHop,
  CacheHitClientHop,
  CacheHitLocalHop,
  CacheHitParallelQuery,
  CnameRedirectHop,
  EngineParallelQuery,
  HopResponsePacket,
  HttpRecordTypeName,
  ParsedDnsResponse,
  ParsedQuestion,
  ResourceRecord,
  TraceResult,
} from '../../../app/shared/contracts';

type Overrides<T> = Partial<T>;

export function makeTrace(overrides: Overrides<TraceResult> = {}): TraceResult {
  return {
    domain: 'example.com',
    recordType: 'A',
    status: 'NOERROR',
    totalLatency: 42,
    dnssecPresent: false,
    answers: [],
    cnameChain: [],
    authZone: null,
    authNs: null,
    hopCount: 0,
    hops: [],
    edges: [],
    timestamp: 1700000000000,
    ...overrides,
  };
}

export function makeBenchmark(
  overrides: Overrides<BenchmarkResult> = {},
): BenchmarkResult {
  const resolver = (latencyMs: number) => ({
    resolver: 'x',
    ip: '1.1.1.1',
    latencyMs,
    rcode: 'NOERROR',
    answerCount: 0,
    answers: [],
  });
  return {
    cloudflare: resolver(10),
    google: resolver(20),
    domain: 'example.com',
    recordType: 'A',
    ...overrides,
  };
}

/** One resource record in the parser's wire shape. */
export function makeRecord(overrides: Overrides<ResourceRecord> = {}): ResourceRecord {
  return {
    name: 'example.com.',
    typeNum: 1,
    typeName: 'A',
    class: 1,
    ttl: 300,
    value: '93.184.216.34',
    startOffset: 29,
    endOffset: 45,
    ...overrides,
  };
}

export function makeQuestion(
  overrides: Overrides<ParsedQuestion> = {},
): ParsedQuestion {
  return {
    name: 'example.com.',
    type: 1,
    typeName: 'A',
    class: 1,
    startOffset: 12,
    endOffset: 29,
    ...overrides,
  };
}

/** Hop response packet subset built by buildHop (no rcodeNum/dnssecPresent keys). */
export function makeHopResponse(
  overrides: Overrides<HopResponsePacket> = {},
): HopResponsePacket {
  return {
    id: 4660,
    rawFlags: 0x8180,
    flags: ['QR', 'RD', 'RA'],
    qdcount: 1,
    ancount: 1,
    nscount: 0,
    arcount: 0,
    questions: [makeQuestion()],
    rcode: 'NOERROR',
    answers: [makeRecord()],
    authority: [],
    additional: [],
    dnssec: { rrsigPresent: false, dnskeyPresent: false, dsPresent: false },
    rawHex: '12 34 81 80 00 01 00 01 00 00 00 00',
    byteLength: 61,
    ...overrides,
  };
}

/** Full parseDnsResponse shape (dissector fixtures). */
export function makePacket(
  overrides: Overrides<ParsedDnsResponse> = {},
): ParsedDnsResponse {
  return {
    id: 4660,
    flags: ['QR', 'AA', 'RD', 'RA'],
    rawFlags: 0x8580,
    opcode: 'QUERY',
    opcodeNum: 0,
    rcode: 'NOERROR',
    rcodeNum: 0,
    qdcount: 1,
    ancount: 1,
    nscount: 1,
    arcount: 0,
    isAuthoritative: true,
    isTruncated: false,
    isRecursionAvail: true,
    questions: [makeQuestion()],
    answers: [makeRecord()],
    authority: [
      makeRecord({
        name: 'example.com.',
        typeNum: 2,
        typeName: 'NS',
        value: 'ns1.example.com.',
        ttl: 3600,
      }),
    ],
    additional: [],
    dnssec: { rrsigPresent: false, dnskeyPresent: false, dsPresent: false },
    dnssecPresent: false,
    rawHex: '12 34 85 80 00 01 00 01 00 01 00 00',
    ...overrides,
  };
}

/** Engine hop built by buildHop (ROOT by default). */
export function makeEngineHop(overrides: Overrides<BuiltHop> = {}): BuiltHop {
  return {
    id: 'hop-root',
    step: 2,
    type: 'ROOT',
    label: 'Root Server (.)',
    server: 'a.root-servers.net.',
    ip: '198.41.0.4',
    port: 53,
    latencyMs: 18,
    cumulativeMs: 30,
    resolvedOverTcp: false,
    failureReason: null,
    attempts: null,
    description: 'Root delegation referral.',
    geo: { flag: '🌐', org: 'ICANN', country: 'United States', city: null, countryCode: 'US' },
    queryDomain: 'example.com',
    queriedTypes: ['A'],
    parallelQueries: null,
    queryPacket: null,
    response: makeHopResponse(),
    ...overrides,
  };
}

export function makeClientHop(overrides: Overrides<BuiltHop> = {}): BuiltHop {
  return makeEngineHop({
    id: 'hop-client',
    step: 1,
    type: 'CLIENT',
    label: 'Stub Resolver',
    server: null,
    ip: null,
    latencyMs: 0,
    cumulativeMs: 0,
    description: 'Query initiated by the browser stub resolver.',
    response: null,
    ...overrides,
  });
}

export function makeLocalHop(overrides: Overrides<BuiltHop> = {}): BuiltHop {
  return makeEngineHop({
    id: 'hop-local',
    step: 1,
    type: 'LOCAL',
    label: 'Recursive Resolver',
    server: 'one.one.one.one.',
    ip: '1.1.1.1',
    latencyMs: 12,
    cumulativeMs: 12,
    description: 'Recursive resolver received the query.',
    ...overrides,
  });
}

export function makeAuthHop(overrides: Overrides<BuiltHop> = {}): BuiltHop {
  return makeEngineHop({
    id: 'hop-auth',
    step: 4,
    type: 'AUTH',
    label: 'Authoritative Server',
    server: 'ns1.example.com.',
    ip: '192.0.2.1',
    latencyMs: 9,
    cumulativeMs: 42,
    description: 'Authoritative answer received.',
    response: makeHopResponse({ flags: ['QR', 'AA', 'RD', 'RA'] }),
    ...overrides,
  });
}

export function makeCnameHop(overrides: Overrides<CnameRedirectHop> = {}): CnameRedirectHop {
  return {
    id: 'hop-cname',
    step: 3,
    type: 'CNAME_REDIRECT',
    label: 'CNAME Redirect',
    server: null,
    ip: null,
    port: null,
    latencyMs: 2,
    cumulativeMs: 40,
    description: 'CNAME alias detected.',
    geo: { flag: '🔀', org: 'Alias' },
    queryDomain: 'www.example.com',
    cnameFrom: 'www.example.com.',
    cnameTo: 'example.com.',
    response: null,
    queriedTypes: ['A'],
    parallelQueries: null,
    ...overrides,
  };
}

export function makeCacheHitClientHop(
  overrides: Overrides<CacheHitClientHop> = {},
): CacheHitClientHop {
  return {
    id: 'cache-client',
    step: 1,
    type: 'CLIENT',
    label: 'Stub Resolver',
    server: null,
    ip: '192.168.1.100',
    port: null,
    latencyMs: 0,
    cumulativeMs: 0,
    parsed: null,
    geo: { flag: '🌐', org: 'Local Network', country: 'Local', city: null, countryCode: null },
    queryDomain: 'example.com',
    description: 'Query initiated.',
    queriedTypes: ['A'],
    parallelQueries: null,
    ...overrides,
  };
}

export function makeCacheHitLocalHop(
  overrides: Overrides<CacheHitLocalHop> = {},
): CacheHitLocalHop {
  return {
    id: 'cache-local',
    step: 2,
    type: 'LOCAL',
    label: 'Resolver Cache Hit',
    server: 'one.one.one.one.',
    ip: '1.1.1.1',
    port: 53,
    latencyMs: 0,
    cumulativeMs: 0,
    queryPacket: {
      id: 4660,
      flags: ['RD'],
      rawFlags: 0x0100,
      opcode: 0,
      rcode: 0,
      qdcount: 1,
      questions: [makeQuestion()],
      rawHex: '12 34 01 00 00 01 00 00 00 00 00 00',
    },
    response: {
      id: 4660,
      flags: ['QR', 'RD', 'RA'],
      rawFlags: 0x8180,
      opcode: 'QUERY',
      opcodeNum: 0,
      rcode: 'NOERROR',
      rcodeNum: 0,
      qdcount: 1,
      ancount: 1,
      nscount: 0,
      arcount: 0,
      questions: [makeQuestion()],
      answers: [makeRecord()],
      authority: [],
      additional: [],
      dnssec: { rrsigPresent: false, dnskeyPresent: false, dsPresent: false },
      dnssecPresent: false,
      rawHex: '12 34 81 80 00 01 00 01 00 00 00 00',
      byteLength: 61,
    },
    geo: { flag: '🌐', org: 'Cloudflare', country: 'United States', city: null, countryCode: 'US' },
    queryDomain: 'example.com',
    description: 'Cache hit response.',
    byteLength: 61,
    queriedTypes: ['A'],
    parallelQueries: [],
    ...overrides,
  };
}

export function makeParallelQuery(
  overrides: Overrides<EngineParallelQuery> = {},
): EngineParallelQuery {
  return {
    type: 'A',
    latencyMs: 20,
    byteLength: 61,
    rcode: 'NOERROR',
    queryPacket: null,
    responsePacket: null,
    resolvedOverTcp: undefined,
    failureReason: undefined,
    attempts: [],
    ...overrides,
  };
}

export function makeCacheHitParallelQuery(
  overrides: Overrides<CacheHitParallelQuery> = {},
): CacheHitParallelQuery {
  return {
    type: 'A' as HttpRecordTypeName,
    latencyMs: 0,
    byteLength: 61,
    rcode: 'NOERROR',
    queryPacket: { id: 4660, flags: ['RD'], rawFlags: 256, questions: [makeQuestion()], rawHex: '12 34' },
    responsePacket: {
      id: 4660,
      flags: ['QR'],
      rawFlags: 0x8180,
      rcode: 'NOERROR',
      answers: [makeRecord()],
      questions: [makeQuestion()],
      authority: [],
      additional: [],
      dnssec: { rrsigPresent: false, dnskeyPresent: false, dsPresent: false },
      dnssecPresent: false,
      rawHex: '12 34 81 80',
    },
    resolvedOverTcp: false,
    failureReason: null,
    attempts: [],
    ...overrides,
  };
}

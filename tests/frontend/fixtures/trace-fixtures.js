/**
 * Shared trace/benchmark fixtures for the frontend store and hook
 * characterization tests (Phase 6, #25). Shapes follow the shared
 * contracts (`AnyTraceResult`, `BenchmarkResult`) in
 * app/shared/contracts.ts.
 */

export function makeTrace(overrides = {}) {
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

export function makeBenchmark(overrides = {}) {
  const resolver = (latencyMs) => ({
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

/**
 * Consumption proof for the shared contracts stub (Phase 0, Q31):
 * a cache-hit-shaped literal (mirrors tests/server/api.test.js)
 * type-checks against CacheHitTraceResult under the test tsconfig.
 * The stub is expanded per-phase against fixtures; this test only
 * proves both projects can import the same type-only module.
 */
import { describe, it, expect } from 'vitest';

import type { CacheHitTraceResult, AnyTraceResult } from '../../app/shared/contracts';

const cacheHit: CacheHitTraceResult = {
  domain: 'example.com',
  recordType: 'A',
  status: 'NOERROR',
  totalLatency: 0,
  dnssecPresent: false,
  answers: [
    { name: 'example.com', typeNum: 1, typeName: 'A', class: 1, ttl: 60, value: '93.184.216.34' },
  ],
  cnameChain: [],
  authZone: null,
  authNs: null,
  hopCount: 2,
  hops: [
    {
      id: 'client-0',
      step: 1,
      type: 'CLIENT',
      label: 'Stub Resolver',
      server: null,
      ip: '127.0.0.1',
      port: null,
      latencyMs: 0,
      cumulativeMs: 0,
      parsed: null,
      geo: { flag: '💻', org: 'Local Machine', country: 'Local', city: null, countryCode: null },
      queryDomain: 'example.com',
      description: 'Initiating trace for cached domain example.com (Cache Hit).',
      queriedTypes: ['A'],
      parallelQueries: null,
    },
  ],
  edges: [
    { step: 1, from: 'client-0', to: 'local-0', label: 'Query (A) — example.com', type: 'query' },
  ],
  timestamp: 1700000000000,
  isCacheHit: true,
};

describe('shared contracts stub', () => {
  it('cache-hit literal conforms to CacheHitTraceResult | TraceResult union', () => {
    const result: AnyTraceResult = cacheHit;
    expect(result.hopCount).toBe(2);
    expect(result.isCacheHit).toBe(true);
  });
});

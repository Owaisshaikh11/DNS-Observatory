/**
 * Characterization fixtures for app/src/stores/useTraceStore
 * (converted from .js in Phase 6, #25), pinned against unconverted
 * behavior (#14 Q32). The store reads localStorage at module load,
 * so each scenario installs a stub before a fresh dynamic import;
 * fetch is stubbed at the global boundary (no live DNS/HTTP).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

function makeTrace(overrides = {}) {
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

function makeBenchmark(overrides = {}) {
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

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => body };
}

function installLocalStorageStub(initial = {}, { throwOnGet = false, throwOnSet = false, throwOnRemove = false } = {}) {
  const data = new Map(Object.entries(initial));
  const stub = {
    getItem: vi.fn((key) => {
      if (throwOnGet) throw new Error('get denied');
      return data.has(key) ? data.get(key) : null;
    }),
    setItem: vi.fn((key, value) => {
      if (throwOnSet) throw new Error('set denied');
      data.set(key, String(value));
    }),
    removeItem: vi.fn((key) => {
      if (throwOnRemove) throw new Error('remove denied');
      data.delete(key);
    }),
    data,
  };
  vi.stubGlobal('localStorage', stub);
  return stub;
}

async function loadStore(initial = {}, options = {}) {
  const storage = installLocalStorageStub(initial, options);
  vi.resetModules();
  const mod = await import('../../app/src/stores/useTraceStore');
  return { store: mod.useTraceStore, storage };
}

const DEFAULT_STATE = {
  domain: '',
  recordType: 'ALL',
  isBenchmarkMode: false,
  benchmarkData: null,
  isBenchmarking: false,
  traceData: null,
  traceError: null,
  activeStep: 0,
  playbackState: 'IDLE',
  isSlowMo: false,
  realTtl: 0,
  selectedHop: null,
  selectedHopId: null,
  completedAt: null,
  resolver: '1.1.1.1 (Cloudflare)',
  activeAbortController: null,
  recentQueries: [],
  bypassCache: true,
};

function resetStore(store) {
  store.setState({ ...DEFAULT_STATE });
}

function state(store) {
  return store.getState();
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('initial state from localStorage', () => {
  it('defaults when storage is empty', async () => {
    const { store } = await loadStore();
    expect(state(store).recentQueries).toEqual([]);
    expect(state(store).bypassCache).toBe(true);
    expect(state(store).domain).toBe('');
    expect(state(store).recordType).toBe('ALL');
    expect(state(store).resolver).toBe('1.1.1.1 (Cloudflare)');
    expect(state(store).playbackState).toBe('IDLE');
    expect(state(store).traceData).toBeNull();
    expect(state(store).benchmarkData).toBeNull();
    expect(state(store).traceError).toBeNull();
    expect(state(store).activeAbortController).toBeNull();
  });

  it('reads stored history and bypass flag', async () => {
    const history = [{ domain: 'example.com', type: 'A' }];
    const { store } = await loadStore({
      dns_trace_history: JSON.stringify(history),
      dns_bypass_cache: 'false',
    });
    expect(state(store).recentQueries).toEqual(history);
    expect(state(store).bypassCache).toBe(false);
  });

  it('treats any stored bypass value other than "true" as false', async () => {
    const { store } = await loadStore({ dns_bypass_cache: 'yes' });
    expect(state(store).bypassCache).toBe(false);
  });

  it('falls back to empty history on malformed JSON and logs', async () => {
    const { store } = await loadStore({ dns_trace_history: '{not json' });
    expect(state(store).recentQueries).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(
      'Failed to parse recent queries:',
      expect.anything(),
    );
  });

  it('falls back to defaults when storage reads throw', async () => {
    const { store } = await loadStore({}, { throwOnGet: true });
    expect(state(store).recentQueries).toEqual([]);
    expect(state(store).bypassCache).toBe(true);
    expect(console.error).toHaveBeenCalledWith(
      'Failed to parse recent queries:',
      expect.anything(),
    );
    expect(console.error).toHaveBeenCalledWith(
      'Failed to load dns_bypass_cache setting:',
      expect.anything(),
    );
  });
});

describe('simple actions', () => {
  let store;

  beforeEach(async () => {
    ({ store } = await loadStore());
    resetStore(store);
  });

  it('setters update their fields', () => {
    state(store).setDomain('example.com');
    state(store).setRecordType('MX');
    state(store).setIsBenchmarkMode(true);
    state(store).setResolver('8.8.8.8 (Google)');
    state(store).setActiveStep(3);
    expect(state(store).domain).toBe('example.com');
    expect(state(store).recordType).toBe('MX');
    expect(state(store).isBenchmarkMode).toBe(true);
    expect(state(store).resolver).toBe('8.8.8.8 (Google)');
    expect(state(store).activeStep).toBe(3);
  });

  it('toggleSlowMo flips isSlowMo both ways', () => {
    state(store).toggleSlowMo();
    expect(state(store).isSlowMo).toBe(true);
    state(store).toggleSlowMo();
    expect(state(store).isSlowMo).toBe(false);
  });

  it('selectedHop and selectedHopId are independent fields (preserved duplication)', () => {
    state(store).setSelectedHop('hop-1');
    expect(state(store).selectedHop).toBe('hop-1');
    expect(state(store).selectedHopId).toBeNull();
    state(store).setSelectedHopId('hop-2');
    expect(state(store).selectedHop).toBe('hop-1');
    expect(state(store).selectedHopId).toBe('hop-2');
  });

  it('replayTrace resets step, playback and selection', () => {
    store.setState({
      activeStep: 5,
      playbackState: 'COMPLETE',
      selectedHop: 'hop-1',
      selectedHopId: 'hop-1',
      completedAt: 123,
    });
    state(store).replayTrace();
    expect(state(store).activeStep).toBe(0);
    expect(state(store).playbackState).toBe('PLAYING');
    expect(state(store).selectedHop).toBeNull();
    expect(state(store).selectedHopId).toBeNull();
    expect(state(store).completedAt).toBeNull();
  });

  it('setBypassCache still updates state when storage throws', async () => {
    const { store: fresh } = await loadStore({}, { throwOnSet: true });
    state(fresh).setBypassCache(false);
    expect(state(fresh).bypassCache).toBe(false);
    expect(console.error).toHaveBeenCalledWith(
      'Failed to save dns_bypass_cache setting:',
      expect.anything(),
    );
  });

  it('setBypassCache writes "true"/"false" to storage', async () => {
    const { store, storage } = await loadStore();
    state(store).setBypassCache(false);
    expect(storage.data.get('dns_bypass_cache')).toBe('false');
    state(store).setBypassCache(true);
    expect(storage.data.get('dns_bypass_cache')).toBe('true');
  });

  it('clearRecentQueries empties history and removes the storage key', async () => {
    const { store, storage } = await loadStore({
      dns_trace_history: JSON.stringify([{ domain: 'example.com', type: 'A' }]),
    });
    state(store).clearRecentQueries();
    expect(state(store).recentQueries).toEqual([]);
    expect(storage.removeItem).toHaveBeenCalledWith('dns_trace_history');
    expect(storage.data.has('dns_trace_history')).toBe(false);
  });

  it('cancelPendingRequests aborts and clears the controller, and is a no-op without one', () => {
    const controller = new AbortController();
    const abortSpy = vi.spyOn(controller, 'abort');
    store.setState({ activeAbortController: controller });
    state(store).cancelPendingRequests();
    expect(abortSpy).toHaveBeenCalledTimes(1);
    expect(state(store).activeAbortController).toBeNull();
    expect(() => state(store).cancelPendingRequests()).not.toThrow();
    expect(state(store).activeAbortController).toBeNull();
  });
});

describe('startTrace resolver mapping', () => {
  const cases = [
    ['1.1.1.1 (Cloudflare)', '1.1.1.1'],
    ['8.8.8.8 (Google)', '8.8.8.8'],
    ['9.9.9.9 (Quad9)', '9.9.9.9'],
    ['System Default', '8.8.8.8'],
    ['192.168.1.1 (LAN)', '192.168.1.1'],
    ['Custom DNS', '1.1.1.1'],
    ['', '1.1.1.1'],
    [null, '1.1.1.1'],
    [undefined, '1.1.1.1'],
  ];

  it.each(cases)('resolver %j maps to %s in the trace body', async (resolver, expected) => {
    const { store } = await loadStore();
    resetStore(store);
    const fetchMock = vi.fn(async () => jsonResponse(makeTrace()));
    vi.stubGlobal('fetch', fetchMock);
    store.setState({ resolver });
    await state(store).startTrace('example.com', 'A');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toEqual({
      domain: 'example.com',
      type: 'A',
      resolver: expected,
      bypassCache: true,
    });
  });
});

describe('startTrace success', () => {
  it('applies trace data, resets selection, records history and persists it', async () => {
    const { store, storage } = await loadStore();
    resetStore(store);
    store.setState({
      selectedHop: 'old-hop',
      selectedHopId: 'old-hop',
      completedAt: 999,
      recentQueries: [
        { domain: 'Example.COM', type: 'A' },
        { domain: 'other.com', type: 'TXT' },
      ],
    });
    const trace = makeTrace();
    const fetchMock = vi.fn(async () => jsonResponse(trace));
    vi.stubGlobal('fetch', fetchMock);

    await state(store).startTrace('example.com', 'A');

    const s = state(store);
    expect(s.traceData).toEqual(trace);
    expect(s.playbackState).toBe('PLAYING');
    expect(s.traceError).toBeNull();
    expect(s.selectedHop).toBeNull();
    expect(s.selectedHopId).toBeNull();
    expect(s.completedAt).toBeNull();
    expect(s.benchmarkData).toBeNull();
    expect(s.isBenchmarking).toBe(false);
    // Case-insensitive domain dedupe, newest first.
    expect(s.recentQueries).toEqual([
      { domain: 'example.com', type: 'A' },
      { domain: 'other.com', type: 'TXT' },
    ]);
    expect(storage.data.get('dns_trace_history')).toBe(JSON.stringify([
      { domain: 'example.com', type: 'A' },
      { domain: 'other.com', type: 'TXT' },
    ]));
    // The live controller stays installed after success.
    expect(s.activeAbortController).toBeInstanceOf(AbortController);
    expect(fetchMock.mock.calls[0][1].signal).toBe(s.activeAbortController.signal);
  });

  it('keeps same-domain entries of a different type and caps history at 5', async () => {
    const { store } = await loadStore();
    resetStore(store);
    store.setState({
      recentQueries: [
        { domain: 'example.com', type: 'MX' },
        { domain: 'a.com', type: 'A' },
        { domain: 'b.com', type: 'A' },
        { domain: 'c.com', type: 'A' },
        { domain: 'd.com', type: 'A' },
      ],
    });
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(makeTrace())));
    await state(store).startTrace('example.com', 'A');
    expect(state(store).recentQueries).toEqual([
      { domain: 'example.com', type: 'A' },
      { domain: 'example.com', type: 'MX' },
      { domain: 'a.com', type: 'A' },
      { domain: 'b.com', type: 'A' },
      { domain: 'c.com', type: 'A' },
    ]);
  });

  it('passes bypassCache=false through to the trace body', async () => {
    const { store } = await loadStore();
    resetStore(store);
    store.setState({ bypassCache: false });
    const fetchMock = vi.fn(async () => jsonResponse(makeTrace()));
    vi.stubGlobal('fetch', fetchMock);
    await state(store).startTrace('example.com', 'TXT');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).bypassCache).toBe(false);
  });

  it('aborts the previously active controller', async () => {
    const { store } = await loadStore();
    resetStore(store);
    const previous = new AbortController();
    const abortSpy = vi.spyOn(previous, 'abort');
    store.setState({ activeAbortController: previous });
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(makeTrace())));
    await state(store).startTrace('example.com', 'A');
    expect(abortSpy).toHaveBeenCalledTimes(1);
    expect(state(store).activeAbortController).not.toBe(previous);
  });

  it('swallows a storage failure while persisting history but still records it', async () => {
    const { store } = await loadStore({}, { throwOnSet: true });
    resetStore(store);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(makeTrace())));
    await state(store).startTrace('example.com', 'A');
    expect(state(store).recentQueries).toEqual([{ domain: 'example.com', type: 'A' }]);
    expect(console.error).toHaveBeenCalledWith(
      'Failed to save recent queries:',
      expect.anything(),
    );
  });
});

describe('startTrace failures', () => {
  it('surfaces the API error string on HTTP error', async () => {
    const { store, storage } = await loadStore();
    resetStore(store);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(
      { error: 'slow down' },
      { ok: false, status: 429 },
    )));
    await state(store).startTrace('example.com', 'A');
    const s = state(store);
    expect(s.traceError).toBe('slow down');
    expect(s.playbackState).toBe('IDLE');
    expect(s.isBenchmarking).toBe(false);
    expect(s.traceData).toBeNull();
    expect(s.recentQueries).toEqual([]);
    expect(storage.data.has('dns_trace_history')).toBe(false);
  });

  it('falls back to "HTTP error <status>" without an error field', async () => {
    const { store } = await loadStore();
    resetStore(store);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({}, { ok: false, status: 500 })));
    await state(store).startTrace('example.com', 'A');
    expect(state(store).traceError).toBe('HTTP error 500');
    expect(state(store).playbackState).toBe('IDLE');
  });

  it('surfaces network rejection messages', async () => {
    const { store } = await loadStore();
    resetStore(store);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await state(store).startTrace('example.com', 'A');
    expect(state(store).traceError).toBe('Failed to fetch');
    expect(state(store).playbackState).toBe('IDLE');
  });

  it.each([
    ['DOMException AbortError', () => new DOMException('The operation was aborted', 'AbortError')],
    ['plain {name:"AbortError"} object', () => ({ name: 'AbortError' })],
  ])('leaves state untouched on %s (early return, playback stays PLAYING)', async (_label, makeError) => {
    const { store } = await loadStore();
    resetStore(store);
    vi.stubGlobal('fetch', vi.fn(async () => { throw makeError(); }));
    await state(store).startTrace('example.com', 'A');
    const s = state(store);
    expect(s.traceError).toBeNull();
    expect(s.traceData).toBeNull();
    expect(s.playbackState).toBe('PLAYING');
    expect(s.recentQueries).toEqual([]);
  });
});

describe('startTrace in benchmark mode', () => {
  function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  }

  it('runs trace+benchmark fetches and stores benchmark data', async () => {
    const { store } = await loadStore();
    resetStore(store);
    store.setState({ isBenchmarkMode: true });
    const benchmark = makeBenchmark();
    const trace = makeTrace();
    const fetchMock = vi.fn(async (url) => (
      url.includes('benchmark') ? jsonResponse(benchmark) : jsonResponse(trace)
    ));
    vi.stubGlobal('fetch', fetchMock);

    await state(store).startTrace('example.com', 'A');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const bodies = fetchMock.mock.calls.map(([url, opts]) => [url, JSON.parse(opts.body)]);
    expect(bodies).toContainEqual(['/api/dns/benchmark', { domain: 'example.com', type: 'A' }]);
    expect(bodies).toContainEqual([
      '/api/dns/trace',
      { domain: 'example.com', type: 'A', resolver: '1.1.1.1', bypassCache: true },
    ]);
    const s = state(store);
    expect(s.traceData).toEqual(trace);
    expect(s.benchmarkData).toEqual(benchmark);
    expect(s.isBenchmarking).toBe(false);
    expect(s.traceError).toBeNull();
  });

  it('marks isBenchmarking while benchmark mode is on', async () => {
    const { store } = await loadStore();
    resetStore(store);
    store.setState({ isBenchmarkMode: true });
    const bench = deferred();
    vi.stubGlobal('fetch', vi.fn((url) => (
      url.includes('benchmark') ? bench.promise : Promise.resolve(jsonResponse(makeTrace()))
    )));
    const started = state(store).startTrace('example.com', 'A');
    // Let the microtask queue run so the synchronous state resets land.
    await Promise.resolve();
    await Promise.resolve();
    expect(state(store).isBenchmarking).toBe(true);
    bench.resolve(jsonResponse(makeBenchmark()));
    await started;
    expect(state(store).isBenchmarking).toBe(false);
  });

  it('records a benchmark failure as traceError while the trace still lands', async () => {
    const { store } = await loadStore();
    resetStore(store);
    store.setState({ isBenchmarkMode: true });
    const bench = deferred();
    const trace = makeTrace();
    vi.stubGlobal('fetch', vi.fn((url) => (
      url.includes('benchmark')
        ? bench.promise
        : Promise.resolve(jsonResponse(trace))
    )));
    const started = state(store).startTrace('example.com', 'A');
    await Promise.resolve();
    await Promise.resolve();
    bench.resolve(jsonResponse({ error: 'bench fail' }, { ok: false, status: 400 }));
    await started;
    const s = state(store);
    expect(s.traceData).toEqual(trace);
    expect(s.benchmarkData).toBeNull();
    expect(s.isBenchmarking).toBe(false);
    expect(s.traceError).toBe('bench fail');
  });

  it('ignores an aborted benchmark fetch without touching traceError', async () => {
    const { store } = await loadStore();
    resetStore(store);
    store.setState({ isBenchmarkMode: true });
    const trace = makeTrace();
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url.includes('benchmark')) {
        throw new DOMException('The operation was aborted', 'AbortError');
      }
      return jsonResponse(trace);
    }));
    await state(store).startTrace('example.com', 'A');
    const s = state(store);
    expect(s.traceData).toEqual(trace);
    expect(s.benchmarkData).toBeNull();
    expect(s.traceError).toBeNull();
  });
});

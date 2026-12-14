import { create } from 'zustand';
import type {
  AnyTraceResult,
  BenchmarkResult,
  HttpRecordTypeName,
} from '../../shared/contracts';

/**
 * Playback lifecycle states. NXDOMAIN is a terminal playback state
 * (not just a trace status): usePlaybackEngine writes the trace
 * status through verbatim on completion.
 */
export type PlaybackState = 'IDLE' | 'PLAYING' | 'PAUSED' | 'COMPLETE' | 'NXDOMAIN';

/**
 * Consumption-side view of playbackState for props/rendering (#49):
 * usePlaybackEngine writes arbitrary trace statuses (e.g. SERVFAIL)
 * into the field verbatim at runtime, so consumers must accept any
 * string and must not rely on PlaybackState exhaustiveness.
 */
export type PlaybackStateLike = PlaybackState | (string & {});

/** One entry in the persisted query history (localStorage shape). */
export interface RecentQuery {
  domain: string;
  type: HttpRecordTypeName;
}

/** Error body served by the /api/dns/* routes (error strings are contract). */
interface ApiErrorBody {
  error?: string;
}

export interface TraceStoreState {
  domain: string;
  recordType: HttpRecordTypeName;
  isBenchmarkMode: boolean;
  benchmarkData: BenchmarkResult | null;
  isBenchmarking: boolean;
  traceData: AnyTraceResult | null;
  traceError: string | null;
  activeStep: number;
  playbackState: PlaybackState;
  isSlowMo: boolean;
  realTtl: number;
  // Duplicated pair preserved from the JS store (spec #25): both
  // fields hold hop ids, written by different pages.
  selectedHop: string | null;
  selectedHopId: string | null;
  completedAt: number | null;
  resolver: string;
  activeAbortController: AbortController | null;
  recentQueries: RecentQuery[];
  bypassCache: boolean;
}

export interface TraceStoreActions {
  setDomain: (domain: string) => void;
  setRecordType: (recordType: HttpRecordTypeName) => void;
  setIsBenchmarkMode: (isBenchmarkMode: boolean) => void;
  setBenchmarkData: (benchmarkData: BenchmarkResult | null) => void;
  setIsBenchmarking: (isBenchmarking: boolean) => void;
  setResolver: (resolver: string) => void;
  setBypassCache: (bypassCache: boolean) => void;
  cancelPendingRequests: () => void;
  startTrace: (domain: string, type: HttpRecordTypeName) => Promise<void>;
  setActiveStep: (step: number) => void;
  setSelectedHop: (hopId: string | null) => void;
  setSelectedHopId: (hopId: string | null) => void;
  toggleSlowMo: () => void;
  replayTrace: () => void;
  clearRecentQueries: () => void;
}

export type TraceStore = TraceStoreState & TraceStoreActions;

/**
 * Narrowing for catch variables (spec #14 Q21), mirroring the server
 * helper: Error instances contribute their message; anything else is
 * stringified. The reject sites here (fetch TypeError, res.json()
 * SyntaxError, thrown Errors) are Error instances, and AbortErrors
 * are filtered by isAbortError first, so user-visible error strings
 * match the JS store; only unreachable non-Error rejections differ
 * (the JS read `.message` as undefined) — the Q21 pattern accepted
 * in the server phases.
 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** AbortError check preserving the JS `error.name === 'AbortError'` read. */
function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'AbortError'
  );
}

const getResolverIp = (name: string | null | undefined): string => {
  if (!name) return '1.1.1.1';
  if (name.includes('1.1.1.1')) return '1.1.1.1';
  if (name.includes('8.8.8.8')) return '8.8.8.8';
  if (name.includes('9.9.9.9')) return '9.9.9.9';
  if (name === 'System Default') return '8.8.8.8';
  const match = name.match(/^([0-9.]+)/);
  return match?.[1] ?? '1.1.1.1';
};

let initialRecentQueries: RecentQuery[] = [];
try {
  const stored = localStorage.getItem('dns_trace_history');
  if (stored) {
    // Photographed trust in the stored shape (issue #8 tracks
    // validating it); this phase changes no runtime behavior.
    initialRecentQueries = JSON.parse(stored) as RecentQuery[];
  }
} catch (e) {
  console.error('Failed to parse recent queries:', e);
}

let initialBypassCache = true;
try {
  const stored = localStorage.getItem('dns_bypass_cache');
  if (stored !== null) {
    initialBypassCache = stored === 'true';
  }
} catch (e) {
  console.error('Failed to load dns_bypass_cache setting:', e);
}

export const useTraceStore = create<TraceStore>()((set, get) => ({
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
  recentQueries: initialRecentQueries,
  bypassCache: initialBypassCache,

  setDomain: (domain) => set({ domain }),
  setRecordType: (recordType) => set({ recordType }),
  setIsBenchmarkMode: (isBenchmarkMode) => set({ isBenchmarkMode }),
  setBenchmarkData: (benchmarkData) => set({ benchmarkData }),
  setIsBenchmarking: (isBenchmarking) => set({ isBenchmarking }),
  setResolver: (resolver) => set({ resolver }),
  setBypassCache: (bypassCache) => {
    set({ bypassCache });
    try {
      localStorage.setItem('dns_bypass_cache', String(bypassCache));
    } catch (e) {
      console.error('Failed to save dns_bypass_cache setting:', e);
    }
  },

  cancelPendingRequests: () => {
    const controller = get().activeAbortController;
    if (controller) {
      controller.abort();
    }
    set({ activeAbortController: null });
  },

  startTrace: async (domain, type) => {
    // Abort existing trace or benchmark requests if active
    const existingController = get().activeAbortController;
    if (existingController) {
      existingController.abort();
    }

    const controller = new AbortController();
    const signal = controller.signal;
    set({ activeAbortController: controller });

    const isBenchmarkMode = get().isBenchmarkMode;
    const resolverName = get().resolver;
    const resolverIp = getResolverIp(resolverName);

    set({
      playbackState: 'PLAYING',
      activeStep: 0,
      traceData: null,
      traceError: null,
      selectedHop: null,
      selectedHopId: null,
      benchmarkData: null,
      isBenchmarking: isBenchmarkMode,
      completedAt: null,
    });

    let benchmarkPromise: Promise<BenchmarkResult | null> = Promise.resolve(null);
    if (isBenchmarkMode) {
      benchmarkPromise = fetch('/api/dns/benchmark', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain, type }),
        signal,
      })
        .then(async (res) => {
          const data: BenchmarkResult & ApiErrorBody = await res.json();
          if (!res.ok) {
            throw new Error(data.error || `HTTP error ${res.status}`);
          }
          set({ benchmarkData: data, isBenchmarking: false });
          return data;
        })
        .catch((error: unknown) => {
          if (isAbortError(error)) return null;
          console.error('Failed to run benchmark:', error);
          set({ isBenchmarking: false, traceError: errorMessage(error) });
          return null;
        });
    }

    try {
      const response = await fetch('/api/dns/trace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domain,
          type,
          resolver: resolverIp,
          bypassCache: get().bypassCache,
        }),
        signal,
      });

      const data: AnyTraceResult & ApiErrorBody = await response.json();
      if (!response.ok) {
        throw new Error(data.error || `HTTP error ${response.status}`);
      }

      set({
        traceData: data,
        playbackState: 'PLAYING',
      });

      // Update query history on success
      const currentQueries = get().recentQueries || [];
      const filtered = currentQueries.filter(
        (q) => !(q.domain.toLowerCase() === domain.toLowerCase() && q.type === type),
      );
      const updated: RecentQuery[] = [{ domain, type }, ...filtered].slice(0, 5);
      set({ recentQueries: updated });
      try {
        localStorage.setItem('dns_trace_history', JSON.stringify(updated));
      } catch (e) {
        console.error('Failed to save recent queries:', e);
      }

      if (isBenchmarkMode) {
        await benchmarkPromise;
      }
    } catch (error: unknown) {
      if (isAbortError(error)) return;
      console.error('Failed to start trace:', error);
      set({ playbackState: 'IDLE', isBenchmarking: false, traceError: errorMessage(error) });
    }
  },

  setActiveStep: (step) => set({ activeStep: step }),
  setSelectedHop: (hopId) => set({ selectedHop: hopId }),
  setSelectedHopId: (hopId) => set({ selectedHopId: hopId }),
  toggleSlowMo: () => set((state) => ({ isSlowMo: !state.isSlowMo })),
  replayTrace: () =>
    set({
      activeStep: 0,
      playbackState: 'PLAYING',
      selectedHop: null,
      selectedHopId: null,
      completedAt: null,
    }),
  clearRecentQueries: () => {
    set({ recentQueries: [] });
    try {
      localStorage.removeItem('dns_trace_history');
    } catch (e) {
      console.error('Failed to clear recent queries:', e);
    }
  },
}));

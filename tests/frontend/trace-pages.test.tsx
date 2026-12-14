// @vitest-environment jsdom
/**
 * Characterization fixtures for VisualizerPage / PacketViewerPage
 * (Phase 7, #26), pinned against unconverted JSX behavior (#14 Q32).
 * Store state is seeded with contract-shaped traces; fetch and the
 * PCAP exporters are mocked at their boundaries (jsdom cannot do
 * downloads), and navigation/store outcomes are asserted directly.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import VisualizerPage from '../../app/src/pages/VisualizerPage';
import PacketViewerPage from '../../app/src/pages/PacketViewerPage';
import { useTraceStore } from '../../app/src/stores/useTraceStore';
import type { PlaybackState } from '../../app/src/stores/useTraceStore';
import type { ParsedQuery } from '../../app/shared/contracts';
import { exportHopPcap, exportTracePcap } from '../../app/src/utils/pcapExporter';
import {
  makeAuthHop,
  makeClientHop,
  makeHopResponse,
  makeLocalHop,
  makePacket,
  makeParallelQuery,
  makeQuestion,
  makeRecord,
  makeTrace,
} from './fixtures/trace-fixtures';

vi.mock('../../app/src/utils/pcapExporter', () => ({
  exportHopPcap: vi.fn(() => true),
  exportTracePcap: vi.fn(() => true),
}));

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location">{loc.pathname + loc.search}</div>;
}

const EDGES = [
  { step: 1, from: 'hop-client', to: 'hop-local', label: 'stub to recursive', type: 'query' as const },
  { step: 2, from: 'hop-local', to: 'hop-root', label: 'recursive to root', type: 'query' as const },
  { step: 3, from: 'hop-root', to: 'hop-auth', label: 'tld to auth', type: 'answer' as const },
];

function traceHops() {
  return [
    makeClientHop({ step: 1 }),
    makeLocalHop({ step: 1 }),
    { ...makeLocalHop({ step: 2, id: 'hop-root', type: 'ROOT' as const, label: 'Root Server (.)', ip: '198.41.0.4' }) },
    makeAuthHop({ step: 4 }),
  ];
}

function seedTrace(overrides = {}) {
  useTraceStore.setState({
    domain: 'example.com',
    recordType: 'A',
    traceData: makeTrace({
      domain: 'example.com',
      recordType: 'A',
      hops: traceHops(),
      edges: EDGES,
      answers: [makeRecord()],
      totalLatency: 42,
    }),
    traceError: null,
    activeStep: 1,
    playbackState: 'PLAYING',
    selectedHop: null,
    selectedHopId: null,
    isBenchmarkMode: false,
    benchmarkData: null,
    isBenchmarking: false,
    resolver: '1.1.1.1 (Cloudflare)',
    completedAt: null,
    ...overrides,
  });
}

function renderVisualizer(entry = '/trace?q=example.com&type=A') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <VisualizerPage />
      <LocationProbe />
    </MemoryRouter>,
  );
}

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn();
});

beforeEach(() => {
  vi.mocked(exportHopPcap).mockClear();
  vi.mocked(exportTracePcap).mockClear();
  seedTrace();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/api/dns/cache')) {
        return { ok: true, status: 200, json: async () => [] };
      }
      return { ok: true, status: 200, json: async () => makeTrace({ domain: 'example.com', hops: traceHops(), edges: EDGES }) };
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('VisualizerPage', () => {
  it('shows the no-session screen without a q param and navigates home from it', async () => {
    renderVisualizer('/trace');
    expect(screen.getByText('No Trace Session')).toBeTruthy();
    fireEvent.click(screen.getByText('← Return to Dashboard'));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/'));
  });

  it('shows the resolving loader while a trace is in flight', async () => {
    // Pending fetch: the loader is a transient state a resolving mock would erase.
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    seedTrace({ traceData: null, domain: '', playbackState: 'IDLE' });
    renderVisualizer();
    expect(await screen.findByText(/TARGET QUERY: EXAMPLE\.COM/, {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText('Resolving Domain')).toBeTruthy();
  });

  it('shows the query-failed screen with the store error uppercased', async () => {
    // Behavior: startTrace clears traceError synchronously, then the
    // failed fetch sets it — the error screen appears once it settles.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: 'upstream exploded' }) })),
    );
    seedTrace({ traceData: null, traceError: null, domain: '' });
    renderVisualizer();
    expect(await screen.findByText('Query Failed', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText('UPSTREAM EXPLODED')).toBeTruthy();
  });

  it('renders the live trace shell: header, LIVE status, tree, hops, logs, inspector', () => {
    renderVisualizer();
    expect(screen.getByText('EXAMPLE.COM')).toBeTruthy();
    expect(screen.getByText('TYPE: A')).toBeTruthy();
    expect(screen.getByText('LIVE')).toBeTruthy();
    expect(screen.getByText('⏸ PAUSE')).toBeTruthy();
    expect(screen.getByText('Spatial Resolution Path')).toBeTruthy();
    expect(screen.getByText('Observatory Logs')).toBeTruthy();
    expect(screen.getByText('Hop Details Inspector')).toBeTruthy();
    // Inspector defaults to the hop targeted by the active edge (step 1 -> LOCAL)
    expect(screen.getByText('Hop 1 // Recursive Resolver')).toBeTruthy();
    expect(screen.getByText('Awaiting resolution data...')).toBeTruthy();
  });

  it('photographs #49: SERVFAIL playback renders DONE, hides records, and fails the tree node', () => {
    // Same documented cast as usePlaybackEngine: the runtime value is
    // an arbitrary trace status, outside the PlaybackState union.
    useTraceStore.setState({ playbackState: 'SERVFAIL' as unknown as PlaybackState });
    renderVisualizer();
    expect(screen.getByText('DONE')).toBeTruthy();
    expect(screen.queryByText('LIVE')).toBeNull();
    expect(screen.getByText('Awaiting resolution data...')).toBeTruthy();
    expect(screen.getAllByText(/RESOLVE FAIL: SERVFAIL/).length).toBeGreaterThan(0);
  });

  it('shows the record sections once playback COMPLETES', () => {
    useTraceStore.setState({ playbackState: 'COMPLETE' });
    renderVisualizer();
    expect(screen.getByText(':: Answer Section')).toBeTruthy();
    expect(screen.getAllByText('93.184.216.34').length).toBeGreaterThan(0);
    expect(screen.queryByText('Awaiting resolution data...')).toBeNull();
  });

  it('drives playback from the keyboard: space pauses, arrows step, R replays, Esc exits', async () => {
    renderVisualizer();
    fireEvent.keyDown(window, { key: ' ' });
    expect(useTraceStore.getState().playbackState).toBe('PAUSED');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(useTraceStore.getState().activeStep).toBe(2);
    fireEvent.keyDown(window, { key: 'r' });
    expect(useTraceStore.getState().activeStep).toBe(0);
    expect(useTraceStore.getState().playbackState).toBe('PLAYING');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/'));
  });

  it('opens the cache drawer from the header controls', async () => {
    renderVisualizer();
    fireEvent.click(screen.getByText('RESOLVER CACHE'));
    expect(await screen.findByText(/Virtual Resolver Cache is empty/, {}, { timeout: 3000 })).toBeTruthy();
  });

  it('collapses the waterfall panel into its strip', () => {
    renderVisualizer();
    // Both panels title their collapse buttons "Collapse Panel"; waterfall is first in DOM order.
    const collapseButtons = screen.getAllByTitle('Collapse Panel');
    expect(collapseButtons.length).toBeGreaterThan(0);
    fireEvent.click(collapseButtons[0] as HTMLElement);
    expect(screen.getByText('RESOLUTION HOPS & TIMINGS [COLLAPSED]')).toBeTruthy();
    fireEvent.click(screen.getByText('[+] EXPAND'));
    expect(screen.queryByText('RESOLUTION HOPS & TIMINGS [COLLAPSED]')).toBeNull();
  });
});

describe('PacketViewerPage', () => {
  const queryPacket: ParsedQuery = {
    header: { id: 4660, flags: 256, qdcount: 1 },
    id: 4660,
    flags: ['RD'],
    rawFlags: 256,
    opcode: 0,
    rcode: 0,
    qdcount: 1,
    ancount: 0,
    nscount: 0,
    arcount: 0,
    questions: [makeQuestion()],
    rawHex: '12 34 01 00 00 01 00 00 00 00 00 00',
    edns: { present: false },
  };

  function renderPacket(entry = '/packet-viewer?q=example.com&type=A') {
    return render(
      <MemoryRouter initialEntries={[entry]}>
        <PacketViewerPage />
        <LocationProbe />
      </MemoryRouter>,
    );
  }

  it('shows awaiting placeholders with no hops', () => {
    seedTrace({ traceData: makeTrace({ hops: [], edges: [] }) });
    renderPacket();
    expect(screen.getByText('Awaiting trace session...')).toBeTruthy();
    expect(screen.getByText('Awaiting Trace Hop Selection...')).toBeTruthy();
  });

  it('defaults selection to the first non-virtual hop and opens on its RESPONSE packet', async () => {
    const local = makeLocalHop({ queryPacket, response: makeHopResponse() });
    seedTrace({
      traceData: makeTrace({ domain: 'example.com', hops: [makeClientHop(), local, makeAuthHop()], edges: EDGES }),
      selectedHopId: null,
    });
    renderPacket();
    expect(await screen.findByText('REQUEST PACKET', {}, { timeout: 3000 })).toBeTruthy();
    await waitFor(() => expect(useTraceStore.getState().selectedHopId).toBe('hop-local'));
    expect(await screen.findByText(/Frame: 12 bytes on wire/, {}, { timeout: 3000 })).toBeTruthy();
    fireEvent.click(screen.getByText('REQUEST PACKET'));
    // TXID value is rendered inside its own <strong> element
    expect(await screen.findByText('0x1234', {}, { timeout: 3000 })).toBeTruthy();
  });

  it('shows the virtual-hop notice for CLIENT/CNAME hops and disables hop export', async () => {
    seedTrace({
      traceData: makeTrace({ domain: 'example.com', hops: [makeClientHop(), makeLocalHop({ queryPacket })], edges: EDGES }),
      selectedHopId: 'hop-client',
    });
    renderPacket();
    expect(await screen.findByText(/Virtual Hop: CLIENT/, {}, { timeout: 3000 })).toBeTruthy();
    fireEvent.click(screen.getByText('Export PCAP'));
    const hopBtn = screen.getByText('DOWNLOAD HOP PCAP').closest('button') as HTMLButtonElement;
    expect(hopBtn.disabled).toBe(true);
  });

  it('navigates back to the trace on Escape', async () => {
    renderPacket();
    await waitFor(() => expect(useTraceStore.getState().selectedHopId).toBeTruthy());
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toBe('/trace?q=example.com&type=A'),
    );
  });

  it('exports hop and trace PCAPs through the mocked exporter', async () => {
    seedTrace({
      traceData: makeTrace({
        domain: 'example.com',
        hops: [makeClientHop(), makeLocalHop({ queryPacket }), makeAuthHop()],
        edges: EDGES,
      }),
      selectedHopId: 'hop-local',
    });
    renderPacket();
    expect(await screen.findByText('Export PCAP', {}, { timeout: 3000 })).toBeTruthy();
    fireEvent.click(screen.getByText('Export PCAP'));
    fireEvent.click(screen.getByText('DOWNLOAD HOP PCAP'));
    expect(exportHopPcap).toHaveBeenCalledTimes(1);
    const hopCall = vi.mocked(exportHopPcap).mock.calls[0];
    if (!hopCall) throw new Error('exportHopPcap was not called');
    expect((hopCall[0] as unknown as { id: string }).id).toBe('hop-local');
    fireEvent.click(screen.getByText('DOWNLOAD TRACE PCAP'));
    expect(exportTracePcap).toHaveBeenCalledTimes(1);
    const traceCall = vi.mocked(exportTracePcap).mock.calls[0];
    if (!traceCall) throw new Error('exportTracePcap was not called');
    const [hopsArg, ts] = traceCall;
    expect(hopsArg).toHaveLength(3);
    expect(ts).toBe(1700000000000);
  });

  it('switches parallel-batch sub-queries and falls back to REQUEST on a timeout sub', async () => {
    const local = makeLocalHop({
      queryPacket,
      parallelQueries: [
        makeParallelQuery({
          type: 'A',
          responsePacket: makePacket(),
          queryPacket,
        }),
        makeParallelQuery({
          type: 'MX',
          rcode: 'TIMEOUT',
          responsePacket: null,
          queryPacket,
        }),
      ],
      response: makeHopResponse(),
    });
    seedTrace({
      traceData: makeTrace({ domain: 'example.com', hops: [makeClientHop(), local], edges: EDGES }),
      selectedHopId: 'hop-local',
    });
    renderPacket();
    expect(await screen.findByText('BATCH:', { exact: false }, { timeout: 3000 })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'MX' }));
    // Timeout sub -> RESPONSE tab disabled + dissector shows its REQUEST packet
    await waitFor(() => {
      const btn = screen.getByText('RESPONSE PACKET').closest('button') as HTMLButtonElement;
      expect(btn.disabled).toBe(true);
    });
    // Tab fallback to REQUEST runs in a setTimeout(0) effect
    expect(await screen.findByText('0x1234', {}, { timeout: 3000 })).toBeTruthy();
  });

  it('selects hops from the list column', async () => {
    seedTrace({
      traceData: makeTrace({
        domain: 'example.com',
        hops: [makeClientHop(), makeLocalHop({ queryPacket }), makeAuthHop()],
        edges: EDGES,
      }),
      selectedHopId: 'hop-local',
    });
    renderPacket();
    expect(await screen.findByText('Trace Resolution Hops', {}, { timeout: 3000 })).toBeTruthy();
    fireEvent.click(screen.getByText('Authoritative Server'));
    await waitFor(() => expect(useTraceStore.getState().selectedHopId).toBe('hop-auth'));
    expect(await screen.findByText(/Name Server Host Target: 192\.0\.2\.1:53/, {}, { timeout: 3000 })).toBeTruthy();
  });
});

// @vitest-environment jsdom
/**
 * Characterization fixtures for the packet-viewer components
 * (Phase 7, #26): PacketHexViewer, DnsDissectorTree, CacheDrawer,
 * CompactTree — pinned against unconverted JSX behavior (#14 Q32).
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import PacketHexViewer from '../../app/src/components/PacketHexViewer';
import DnsDissectorTree from '../../app/src/components/DnsDissectorTree';
import type { DnsDissectorTreeProps } from '../../app/src/components/DnsDissectorTree';
import CacheDrawer from '../../app/src/components/CacheDrawer';
import CompactTree from '../../app/src/components/CompactTree';
import { useTraceStore } from '../../app/src/stores/useTraceStore';
import {
  makeAuthHop,
  makeCacheHitLocalHop,
  makeClientHop,
  makeCnameHop,
  makeEngineHop,
  makeHopResponse,
  makeLocalHop,
  makePacket,
  makeRecord,
} from './fixtures/trace-fixtures';

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  useTraceStore.setState({ bypassCache: true, traceData: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const dissectorProps = (overrides: Partial<DnsDissectorTreeProps> = {}): DnsDissectorTreeProps => ({
  packet: makePacket(),
  timestamp: 1700000000000,
  ip: '192.0.2.1',
  port: 53,
  tab: 'RESPONSE',
  resolvedOverTcp: false,
  isTimeout: false,
  openNodes: { header: true, questions: true, answers: true, authority: true, additional: true },
  toggleNode: vi.fn(),
  hoverBytes: vi.fn(),
  ...overrides,
});

describe('PacketHexViewer', () => {
  it('shows the missing-payload notice without hex', () => {
    render(<PacketHexViewer hexString={undefined} hoveredRange={null} />);
    expect(screen.getByText('No byte stream payload available.')).toBeTruthy();
  });

  it('renders the byte count header, TXID/flags coloring, ASCII column and hover highlight', () => {
    render(<PacketHexViewer hexString="12 34 81 80 41 42" hoveredRange={{ start: 2, end: 4 }} />);
    expect(screen.getByText(/Packet Byte Grid \/\/ 6 bytes captured/)).toBeTruthy();
    expect(screen.getByText('Highlighting bytes 2 - 3')).toBeTruthy();
    const txSpan = screen.getByText('12');
    expect(txSpan.className).toContain('#F92672');
    const flagSpan = screen.getByText('81');
    expect(flagSpan.className).toContain('bg-accent');
    const plain = screen.getByText('41');
    expect(plain.className).not.toContain('bg-accent');
    // ASCII column reduce-joins per-byte chars into one text node:
    // 12->'.' 34->'4' 81->'.' 80->'.' 41->'A' 42->'B'
    expect(screen.getByText('.4..AB')).toBeTruthy();
    expect(screen.getByText(/Transaction ID/)).toBeTruthy();
  });

  it('omits the highlight label without a hovered range', () => {
    render(<PacketHexViewer hexString="12 34" hoveredRange={null} />);
    expect(screen.queryByText(/Highlighting bytes/)).toBeNull();
  });
});

describe('DnsDissectorTree', () => {
  it('shows the timed-out notice (UDP vs TCP wording) only on the RESPONSE tab', () => {
    render(<DnsDissectorTree {...dissectorProps({ isTimeout: true, resolvedOverTcp: false })} />);
    expect(screen.getByText(/Query Timed Out\. No UDP response packet/)).toBeTruthy();
    cleanup();
    render(<DnsDissectorTree {...dissectorProps({ isTimeout: true, resolvedOverTcp: true })} />);
    expect(screen.getByText(/Query Timed Out\. No TCP response packet/)).toBeTruthy();
    cleanup();
    render(<DnsDissectorTree {...dissectorProps({ isTimeout: true, tab: 'REQUEST' })} />);
    expect(screen.queryByText(/Query Timed Out/)).toBeNull();
    expect(screen.getByText(/Frame: 12 bytes on wire/)).toBeTruthy();
  });

  it('shows the missing-payload notice when no packet is supplied', () => {
    render(<DnsDissectorTree {...dissectorProps({ packet: null, tab: 'REQUEST' })} />);
    expect(screen.getByText('Packet payload missing for this segment.')).toBeTruthy();
  });

  it('decodes frame info, flags, counts and section headers from the packet', () => {
    render(<DnsDissectorTree {...dissectorProps()} />);
    expect(screen.getByText(/Frame: 12 bytes on wire, 12 bytes captured/)).toBeTruthy();
    expect(screen.getByText(/Arrival Time: 2023-11-14T22:13:20\.000Z/)).toBeTruthy();
    expect(screen.getByText(/Name Server Host Target: 192\.0\.2\.1:53/)).toBeTruthy();
    expect(screen.getByText(/Domain Name System \(Response\)/)).toBeTruthy();
    expect(screen.getByText(/Flags: 0x8580 \(Response, RCODE: NOERROR\)/)).toBeTruthy();
    expect(screen.getByText(/1\.\.\. \.\.\.\. \.\.\.\. \.\.\.\. = Response: Message is a response/)).toBeTruthy();
    expect(screen.getByText(/Authoritative: Server is an authority/)).toBeTruthy();
    expect(screen.getByText(/Truncated: Message is NOT truncated/)).toBeTruthy();
    expect(screen.getByText(/Reply code: No error \(0\)/)).toBeTruthy();
    expect(screen.getByText('Questions count: 1')).toBeTruthy();
    expect(screen.getByText('Answer RRs count: 1')).toBeTruthy();
    expect(screen.getByText('Authority RRs count: 1')).toBeTruthy();
    expect(screen.getByText(/Answers Section \(1 records\)/)).toBeTruthy();
    // Question and answer rows both render this line
    expect(screen.getAllByText(/example\.com\.: type A, class IN/).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Address/Target: 93.184.216.34')).toBeTruthy();
  });

  it('toggles sections and reports hover ranges through the callbacks', () => {
    const props = dissectorProps();
    render(<DnsDissectorTree {...props} />);
    fireEvent.click(screen.getByText(/Flags: 0x8580/));
    expect(props.toggleNode).toHaveBeenCalledWith('header');
    fireEvent.click(screen.getByText(/Answers Section/));
    expect(props.toggleNode).toHaveBeenCalledWith('answers');
    fireEvent.mouseEnter(screen.getByText(/Transaction ID:/));
    expect(props.hoverBytes).toHaveBeenCalledWith(0, 2);
    fireEvent.mouseLeave(screen.getByText(/Transaction ID:/));
    expect(props.hoverBytes).toHaveBeenCalledWith(null);
  });

  it('hides section bodies when their node is closed', () => {
    render(
      <DnsDissectorTree
        {...dissectorProps({ openNodes: { header: false, questions: false, answers: false, authority: false, additional: false } })}
      />,
    );
    expect(screen.getByText(/Answers Section \(1 records\)/)).toBeTruthy();
    expect(screen.queryByText('Address/Target: 93.184.216.34')).toBeNull();
  });

  it('dissects MX/SOA values and OPT/ECS additional records field by field', () => {
    const packet = makePacket({
      answers: [
        makeRecord({
          typeNum: 15,
          typeName: 'MX',
          value: { preference: 10, exchange: 'mail.example.com.' },
        }),
      ],
      authority: [
        makeRecord({
          typeNum: 6,
          typeName: 'SOA',
          value: {
            mname: 'ns1.example.com.',
            rname: 'hostmaster.example.com.',
            serial: 2024010101,
            refresh: 7200,
            retry: 3600,
            expire: 1209600,
            minimum: 300,
          },
        }),
      ],
      additional: [
        makeRecord({
          name: '.',
          typeNum: 41,
          typeName: 'OPT',
          value: 'OPT ',
          isOpt: true,
          optDetails: {
            udpPayloadSize: 1232,
            extendedRcode: 0,
            version: 0,
            dnssecOk: true,
            options: [
              {
                code: 8,
                name: 'ECS',
                value: { family: 1, sourceMask: 24, scopeMask: 0, address: '20.0.0.0' },
              },
            ],
          },
        }),
      ],
    });
    render(<DnsDissectorTree {...dissectorProps({ packet })} />);
    expect(screen.getByText('MX Preference: 10 | Mail server exchange: mail.example.com.')).toBeTruthy();
    expect(screen.getByText('Primary DNS nameserver: ns1.example.com.')).toBeTruthy();
    expect(screen.getByText(/Serial: 2024010101/)).toBeTruthy();
    expect(screen.getByText("Sender's UDP payload size: 1232 bytes")).toBeTruthy();
    expect(screen.getByText(/ECS: 20\.0\.0\.0\/24 \(Scope mask: \/0\)/)).toBeTruthy();
  });

  it('reads the alternate qdCount/anCount spellings when the canonical ones are absent', () => {
    const packet = { ...makePacket(), qdcount: undefined, qdCount: 3, ancount: undefined, anCount: 7 };
    render(<DnsDissectorTree {...dissectorProps({ packet })} />);
    expect(screen.getByText('Questions count: 3')).toBeTruthy();
    expect(screen.getByText('Answer RRs count: 7')).toBeTruthy();
  });
});

describe('CacheDrawer', () => {
  const entry = (overrides = {}) => ({
    domain: 'example.com',
    type: 'A',
    answers: [makeRecord()],
    originalTtl: 300,
    expiresAt: Date.now() + 300_000,
    ttlRemaining: 300,
    status: 'NOERROR',
    ...overrides,
  });

  const stubFetch = (entries: unknown[]) => {
    const fetchMock = vi.fn(async (url: string, init?: { method?: string }) => {
      if (url === '/api/dns/cache' && (!init || !init.method || init.method === 'GET')) {
        return { ok: true, json: async () => entries };
      }
      return { ok: true, json: async () => ({ success: true }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('renders nothing while closed', () => {
    stubFetch([]);
    const { container } = render(<CacheDrawer isOpen={false} onClose={vi.fn()} />);
    expect(container.firstElementChild).toBeNull();
  });

  it('loads entries, filters by search, and shows the empty-filter notice', async () => {
    stubFetch([entry()]);
    render(<CacheDrawer isOpen onClose={vi.fn()} />);
    expect(await screen.findByText('example.com', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText(/Cached Records \(1\)/)).toBeTruthy();
    expect(screen.getByText('93.184.216.34')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Search records by domain or type...'), {
      target: { value: 'nomatch' },
    });
    expect(screen.getByText('[ No matching records found ]')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Search records by domain or type...'), {
      target: { value: 'EXAMPLE' },
    });
    expect(screen.getByText('example.com')).toBeTruthy();
  });

  it('shows the empty-database notice and NXDOMAIN entries without answers', async () => {
    stubFetch([]);
    const empty = render(<CacheDrawer isOpen onClose={vi.fn()} />);
    expect(
      await screen.findByText(/Virtual Resolver Cache is empty/, {}, { timeout: 3000 }),
    ).toBeTruthy();
    expect(empty.container.textContent).toContain('Flush Cache Database');
    cleanup();
    stubFetch([entry({ domain: 'nope.example.com', status: 'NXDOMAIN', answers: [] })]);
    render(<CacheDrawer isOpen onClose={vi.fn()} />);
    expect(await screen.findByText('nope.example.com', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText(/NXDOMAIN \(Non-Existent Domain\)/)).toBeTruthy();
  });

  it('collapses/expands entries and bulk toggles', async () => {
    stubFetch([entry()]);
    render(<CacheDrawer isOpen onClose={vi.fn()} />);
    expect(await screen.findByText('93.184.216.34', {}, { timeout: 3000 })).toBeTruthy();
    fireEvent.click(screen.getByText('[-] COLLAPSE ALL'));
    await waitFor(() => expect(screen.queryByText('93.184.216.34')).toBeNull());
    fireEvent.click(screen.getByText('[+] EXPAND ALL'));
    expect(await screen.findByText('93.184.216.34', {}, { timeout: 3000 })).toBeTruthy();
  });

  it('flushes the whole cache and evicts single entries through the API', async () => {
    const fetchMock = stubFetch([entry(), entry({ domain: 'other.example.com', type: 'MX' })]);
    render(<CacheDrawer isOpen onClose={vi.fn()} />);
    expect(await screen.findByText('other.example.com', {}, { timeout: 3000 })).toBeTruthy();
    const evictButtons = screen.getAllByTitle('Evict Record');
    expect(evictButtons.length).toBeGreaterThan(0);
    fireEvent.click(evictButtons[0] as HTMLElement);
    await waitFor(() => expect(screen.queryByText('example.com')).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/dns/cache',
      expect.objectContaining({ method: 'DELETE' }),
    );
    fireEvent.click(screen.getByText('Flush Cache Database'));
    expect(
      await screen.findByText(/Virtual Resolver Cache is empty/, {}, { timeout: 3000 }),
    ).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/dns/cache/clear', { method: 'POST' });
  });

  it('switches the bypass-cache mode through the store setter', async () => {
    stubFetch([]);
    render(<CacheDrawer isOpen onClose={vi.fn()} />);
    expect(await screen.findByText(/Virtual Resolver Cache is empty/, {}, { timeout: 3000 })).toBeTruthy();
    fireEvent.click(screen.getByText('Active Cache'));
    expect(useTraceStore.getState().bypassCache).toBe(false);
    fireEvent.click(screen.getByText('Bypass Cache'));
    expect(useTraceStore.getState().bypassCache).toBe(true);
  });

  it('drops entries whose remaining TTL counts down to zero', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    stubFetch([
      entry({ expiresAt: 1_700_000_000_500, ttlRemaining: 1 }),
    ]);
    render(<CacheDrawer isOpen onClose={vi.fn()} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText('example.com')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.queryByText('example.com')).toBeNull();
  });
});

describe('CompactTree', () => {
  const client = makeClientHop({ step: 1 });
  const local = makeLocalHop({ step: 1 });
  const root = makeEngineHop({ step: 2 });
  const edges = [
    { step: 1, from: 'hop-client', to: 'hop-local', label: 'stub to recursive', type: 'query' as const },
    { step: 2, from: 'hop-local', to: 'hop-root', label: 'recursive to root', type: 'query' as const },
  ];

  it('renders reached nodes with IPs and labels only for edges at/below the active step', () => {
    render(
      <CompactTree hops={[client, local, root]} edges={edges} selectedHop={null} onSelectHop={vi.fn()} activeStep={1} playbackState="PLAYING" isCacheHit={false} recordType="A" />,
    );
    expect(screen.getByText('stub to recursive')).toBeTruthy();
    expect(screen.queryByText('recursive to root')).toBeNull();
    expect(screen.getByText('1.1.1.1 · 12ms')).toBeTruthy();
    // Root is not reached at step 1
    expect(screen.getByText('?.?.?.?')).toBeTruthy();
    expect(screen.getByText('Awaiting Connection...')).toBeTruthy();
  });

  it('only selects reached nodes on click', () => {
    const onSelectHop = vi.fn();
    render(
      <CompactTree hops={[client, local, root]} edges={edges} selectedHop={null} onSelectHop={onSelectHop} activeStep={1} playbackState="PAUSED" isCacheHit={false} recordType="A" />,
    );
    fireEvent.click(screen.getByText('Recursive Resolver'));
    expect(onSelectHop).toHaveBeenCalledWith('hop-local');
    onSelectHop.mockClear();
    fireEvent.click(screen.getByText('Root Server (.)'));
    expect(onSelectHop).not.toHaveBeenCalled();
  });

  it('photographs #49: SERVFAIL playback fails the final node with the raw status', () => {
    render(
      <CompactTree hops={[client, local]} edges={edges.slice(0, 1)} selectedHop={null} onSelectHop={vi.fn()} activeStep={5} playbackState="SERVFAIL" isCacheHit={false} recordType="A" />,
    );
    expect(screen.getByText('RESOLVE FAIL: SERVFAIL')).toBeTruthy();
    expect(screen.getByText('Failed at this resolver')).toBeTruthy();
    expect(screen.getAllByText('SERVFAIL').length).toBeGreaterThan(0);
  });

  it('renders CNAME redirect nodes with their alias lines when reached', () => {
    const cname = makeCnameHop({ step: 2 });
    const auth = makeAuthHop({ step: 3 });
    render(
      <CompactTree
        hops={[local, cname, auth]}
        edges={[
          { step: 1, from: 'hop-local', to: 'hop-cname', label: 'alias hop', type: 'query' as const },
          { step: 2, from: 'hop-cname', to: 'hop-auth', label: 'follow alias', type: 'query' as const },
        ]}
        selectedHop={null}
        onSelectHop={vi.fn()}
        activeStep={2}
        playbackState="COMPLETE"
        isCacheHit={false}
        recordType="CNAME"
      />,
    );
    expect(screen.getByText(/→ example\.com\. · 2ms/)).toBeTruthy();
    expect(screen.getByText('Alias of www.example.com.')).toBeTruthy();
  });

  it('renders the zoom toolbar and tolerates zoom/reset clicks under jsdom geometry', () => {
    render(
      <CompactTree hops={[client, local]} edges={edges.slice(0, 1)} selectedHop={null} onSelectHop={vi.fn()} activeStep={1} playbackState="PLAYING" isCacheHit={false} recordType="A" />,
    );
    fireEvent.click(screen.getByText('+'));
    fireEvent.click(screen.getByText('-'));
    fireEvent.click(screen.getByText('RESET'));
    expect(screen.getByText('Recursive Resolver')).toBeTruthy();
  });

  it('renders cache-hit hops (local cache response tooltip data path)', () => {
    const cacheLocal = makeCacheHitLocalHop();
    render(
      <CompactTree
        hops={[makeClientHop({ step: 1 }), cacheLocal]}
        edges={[{ step: 1, from: 'hop-client', to: 'cache-local', label: 'cache query', type: 'query' as const }]}
        selectedHop={null}
        onSelectHop={vi.fn()}
        activeStep={1}
        playbackState="COMPLETE"
        isCacheHit
        recordType="A"
      />,
    );
    expect(screen.getByText('cache query')).toBeTruthy();
    expect(screen.getByText('Resolver Cache Hit')).toBeTruthy();
  });
});

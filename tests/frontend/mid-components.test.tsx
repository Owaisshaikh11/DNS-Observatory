// @vitest-environment jsdom
/**
 * Characterization fixtures for the mid-tier interactive components
 * (Phase 7, #26): ConsoleLogger, VisualizerControls, SearchInput,
 * Footer — pinned against unconverted JSX behavior (#14 Q32).
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import type { RefObject } from 'react';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import ConsoleLogger from '../../app/src/components/ConsoleLogger';
import VisualizerControls from '../../app/src/components/VisualizerControls';
import SearchInput from '../../app/src/components/SearchInput';
import Footer from '../../app/src/components/Footer';
import { useTraceStore } from '../../app/src/stores/useTraceStore';
import {
  makeAuthHop,
  makeBenchmark,
  makeCacheHitLocalHop,
  makeClientHop,
  makeCnameHop,
  makeEngineHop,
  makeHopResponse,
  makeLocalHop,
} from './fixtures/trace-fixtures';
import type { RecentQuery } from '../../app/src/stores/useTraceStore';

beforeAll(() => {
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useTraceStore.setState({ traceData: null, completedAt: null });
});

describe('ConsoleLogger', () => {
  const hops = [
    makeClientHop({ step: 1, cumulativeMs: 0 }),
    makeLocalHop({ step: 1, cumulativeMs: 500 }),
    makeEngineHop({ step: 2, cumulativeMs: 1500 }),
    makeAuthHop({ step: 4, cumulativeMs: 2500 }),
  ];

  it('emits no hop lines before the first step, then CLIENT/LOCAL lines at step 1', () => {
    const at0 = render(
      <ConsoleLogger hops={hops} activeStep={0} domain="example.com" recordType="A" isBenchmarkMode={false} playbackState="PLAYING" isNxDomain={false} benchmarkData={null} />,
    );
    expect(screen.getByText('Observatory Logs')).toBeTruthy();
    expect(at0.container.textContent).not.toContain('[CLIENT]');
    cleanup();
    render(
      <ConsoleLogger hops={hops} activeStep={1} domain="example.com" recordType="ALL" isBenchmarkMode={false} playbackState="PLAYING" isNxDomain={false} benchmarkData={null} />,
    );
    expect(screen.getByText(/Initiating trace query for "EXAMPLE.COM" \(Record Type: ALL\)/)).toBeTruthy();
    expect(screen.getByText(/ANY query deprecated by RFC 8482/)).toBeTruthy();
    expect(screen.getByText('Sending UDP query packet payload to Recursive Resolver')).toBeTruthy();
    expect(screen.getByText(/Query received by Recursive Resolver/)).toBeTruthy();
    // ROOT step 2 not reached yet at activeStep 1
    expect(screen.queryByText(/Querying Root Authority/)).toBeNull();
  });

  it('emits ROOT/AUTH lines with counts, and the retransmit line only at step+2', () => {
    const root = makeEngineHop({
      step: 2,
      response: makeHopResponse({
        authority: [makeRecordCount(), makeRecordCount(), makeRecordCount()],
      }),
    });
    function makeRecordCount() {
      return { name: 'com.', typeNum: 2, typeName: 'NS', class: 1, ttl: 100, value: 'a.gtld-servers.net.' };
    }
    const all = [makeClientHop({ step: 1, cumulativeMs: 0 }), makeLocalHop({ step: 1, cumulativeMs: 500 }), root, makeAuthHop({ step: 4, cumulativeMs: 2500 })];
    render(
      <ConsoleLogger hops={all} activeStep={4} domain="example.com" recordType="A" isBenchmarkMode={false} playbackState="PLAYING" isNxDomain={false} benchmarkData={null} />,
    );
    expect(screen.getByText(/Querying Root Authority/)).toBeTruthy();
    expect(screen.getByText(/Found 3 TLD servers/)).toBeTruthy();
    expect(screen.getByText(/Final answer received \(RCODE: NOERROR, AA Flag: 1\)\. Found 1 answers\./)).toBeTruthy();
    expect(screen.queryByText(/Retransmitting payload/)).toBeNull();
    cleanup();
    render(
      <ConsoleLogger hops={all} activeStep={6} domain="example.com" recordType="A" isBenchmarkMode={false} playbackState="PLAYING" isNxDomain={false} benchmarkData={null} />,
    );
    expect(screen.getByText(/Iterative sequence completed\. Retransmitting payload to Stub Resolver\./)).toBeTruthy();
  });

  it('narrates CNAME redirects and cache-hit LOCAL hops', () => {
    render(
      <ConsoleLogger
        hops={[makeCnameHop({ step: 2, cumulativeMs: 100 })]}
        activeStep={2}
        domain="www.example.com"
        recordType="A"
        isBenchmarkMode={false}
        playbackState="PAUSED"
        isNxDomain={false}
        benchmarkData={null}
      />,
    );
    expect(screen.getByText(/CNAME alias redirection: "WWW\.EXAMPLE\.COM\." -> "EXAMPLE\.COM\."/)).toBeTruthy();
    cleanup();
    const cacheLocal = makeCacheHitLocalHop({
      response: {
        ...makeCacheHitLocalHop().response,
        rcode: 'NXDOMAIN',
        answers: [],
      },
    });
    render(
      <ConsoleLogger
        hops={[makeClientHop({ step: 1 }), cacheLocal]}
        activeStep={1}
        domain="example.com"
        recordType="A"
        isBenchmarkMode={false}
        playbackState="COMPLETE"
        isNxDomain
        benchmarkData={null}
      />,
    );
    expect(screen.getByText('Sending query to Recursive Resolver at 1.1.1.1')).toBeTruthy();
    expect(screen.getByText(/Negative Cache Hit!/)).toBeTruthy();
    expect(screen.getByText(/0 records resolved/)).toBeTruthy();
  });

  it('photographs #49-adjacent layout rule: benchmark col-span only on COMPLETE/NXDOMAIN, not SERVFAIL', () => {
    const bench = makeBenchmark();
    const done = render(
      <ConsoleLogger hops={[]} activeStep={0} domain="example.com" recordType="A" isBenchmarkMode playbackState="COMPLETE" isNxDomain={false} benchmarkData={bench} />,
    );
    expect(done.container.firstElementChild?.className).toContain('md:col-span-3');
    cleanup();
    const servfail = render(
      <ConsoleLogger hops={[]} activeStep={0} domain="example.com" recordType="A" isBenchmarkMode playbackState="SERVFAIL" isNxDomain={false} benchmarkData={bench} />,
    );
    expect(servfail.container.firstElementChild?.className).not.toContain('md:col-span-3');
    expect(servfail.container.firstElementChild?.className).toContain('w-full');
  });
});

describe('VisualizerControls', () => {
  const handlers = () => ({
    handlePrev: vi.fn(),
    handleNext: vi.fn(),
    togglePlayback: vi.fn(),
    toggleSlowMo: vi.fn(),
    handleReplay: vi.fn(),
    handleToggleCacheDrawer: vi.fn(),
    onInspectPackets: vi.fn(),
  });

  it('disables PREV at step 0 and NEXT at the final edge; fires every handler', () => {
    const h = handlers();
    render(
      <VisualizerControls activeStep={0} edgesLength={3} playbackState="PAUSED" isSlowMo={false} isCacheOpen={false} showNudge={false} {...h} />,
    );
    expect(screen.getByText('◀ PREV')).toHaveProperty('disabled', true);
    expect(screen.getByText('NEXT ▶')).toHaveProperty('disabled', false);
    fireEvent.click(screen.getByText('NEXT ▶'));
    fireEvent.click(screen.getByText('⏵ PLAY'));
    fireEvent.click(screen.getByText('SLOW-MO'));
    fireEvent.click(screen.getByText('↻ REPLAY'));
    fireEvent.click(screen.getByText('INSPECT PACKETS'));
    fireEvent.click(screen.getByText('RESOLVER CACHE'));
    expect(h.handleNext).toHaveBeenCalledTimes(1);
    expect(h.togglePlayback).toHaveBeenCalledTimes(1);
    expect(h.toggleSlowMo).toHaveBeenCalledTimes(1);
    expect(h.handleReplay).toHaveBeenCalledTimes(1);
    expect(h.onInspectPackets).toHaveBeenCalledTimes(1);
    expect(h.handleToggleCacheDrawer).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Cache Inspection Active/)).toBeNull();
  });

  it('shows PAUSE + accent state while PLAYING, PLAY for arbitrary non-PLAYING states (#49)', () => {
    const h = handlers();
    const playing = render(
      <VisualizerControls activeStep={1} edgesLength={3} playbackState="PLAYING" isSlowMo isCacheOpen showNudge {...h} />,
    );
    expect(screen.getByText('⏸ PAUSE')).toBeTruthy();
    expect(screen.getByText(/Cache Inspection Active/)).toBeTruthy();
    expect(screen.getByText(/Check the active TTLs/)).toBeTruthy();
    expect(playing.container.innerHTML).toContain('border-accent');
    cleanup();
    render(
      <VisualizerControls activeStep={3} edgesLength={3} playbackState="SERVFAIL" isSlowMo={false} isCacheOpen={false} showNudge={false} {...h} />,
    );
    expect(screen.getByText('⏵ PLAY')).toBeTruthy();
    expect(screen.getByText('NEXT ▶')).toHaveProperty('disabled', true);
  });
});

describe('SearchInput', () => {
  const recent: RecentQuery[] = [
    { domain: 'google.com', type: 'A' },
    { domain: 'github.com', type: 'MX' },
  ];

  const baseProps = () => ({
    domainInput: '',
    setDomainInput: vi.fn(),
    isFocused: false,
    handleInputFocus: vi.fn(),
    handleInputBlur: vi.fn(),
    inputError: false,
    pasteError: null,
    setPasteError: vi.fn(),
    validationErrors: [] as string[],
    recentQueries: recent,
    clearRecentQueries: vi.fn(),
    handleRecentQueryClick: vi.fn(),
    handleNativePaste: vi.fn(),
    handleMobilePaste: vi.fn(),
    inputRef: { current: null },
    showHistory: false,
    setShowHistory: vi.fn(),
    highlightedIndex: -1,
    setHighlightedIndex: vi.fn(),
  });

  it('types the rotating placeholder when the input is empty', () => {
    vi.useFakeTimers();
    const props = baseProps();
    render(<SearchInput {...props} />);
    expect(screen.queryByText('GOOGLE.COM', { exact: false })).toBeNull();
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(screen.getByText(/G/)).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(120 * 3);
    });
    expect(screen.getByText(/GOOG/)).toBeTruthy();
  });

  it('shows READY FOR TRACE when valid, first validation error when invalid, paste error above both', () => {
    const props = baseProps();
    const valid = render(<SearchInput {...props} domainInput="example.com" />);
    expect(screen.getByText('EXAMPLE.COM')).toBeTruthy();
    expect(screen.getByText(/READY FOR TRACE \/\/ PROTOCOL OK/)).toBeTruthy();
    cleanup();
    render(<SearchInput {...props} domainInput="bad_domain" validationErrors={['Spaces are not allowed', 'second']} pasteError="Invalid domain name pasted" />);
    expect(screen.getByText(/PASTE REJECTED: Invalid domain name pasted/)).toBeTruthy();
    expect(screen.queryByText(/READY FOR TRACE/)).toBeNull();
    cleanup();
    render(<SearchInput {...props} domainInput="bad_domain" validationErrors={['Spaces are not allowed', 'second']} />);
    expect(screen.getByText('Spaces are not allowed')).toBeTruthy();
    expect(screen.queryByText('second')).toBeNull();
    void valid;
  });

  it('lowercases typed input and clears paste error + highlight', () => {
    const props = baseProps();
    render(<SearchInput {...props} pasteError="oops" />);
    const input = document.querySelector('input[type="text"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'ExAmPle.COM' } });
    expect(props.setDomainInput).toHaveBeenCalledWith('example.com');
    expect(props.setPasteError).toHaveBeenCalledWith(null);
    expect(props.setHighlightedIndex).toHaveBeenCalledWith(-1);
  });

  it('cycles history with arrows, selects with Enter, closes with Escape', () => {
    const props = baseProps();
    const { container } = render(<SearchInput {...props} domainInput="g" />);
    const input = container.querySelector('input') as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(props.setShowHistory).toHaveBeenCalledWith(true);
    expect(props.setHighlightedIndex).toHaveBeenCalledWith(0);
    cleanup();
    const props2 = baseProps();
    const second = render(<SearchInput {...props2} domainInput="g" showHistory highlightedIndex={1} />);
    const input2 = second.container.querySelector('input') as HTMLInputElement;
    // Highlighted history entry takes over the display line
    expect(screen.getByText('GITHUB.COM')).toBeTruthy();
    fireEvent.keyDown(input2, { key: 'Enter' });
    expect(props2.handleRecentQueryClick).toHaveBeenCalledWith(recent[1]);
    fireEvent.keyDown(input2, { key: 'Escape' });
    expect(props2.setShowHistory).toHaveBeenCalledWith(false);
    expect(props2.setHighlightedIndex).toHaveBeenCalledWith(-1);
    fireEvent.keyDown(input2, { key: 'ArrowUp' });
    expect(props2.setHighlightedIndex).toHaveBeenCalledWith(expect.any(Function));
  });

  it('invokes the mobile paste button', () => {
    const props = baseProps();
    render(<SearchInput {...props} />);
    fireEvent.click(screen.getByTitle('Paste from clipboard'));
    expect(props.handleMobilePaste).toHaveBeenCalledTimes(1);
  });
});

describe('Footer', () => {
  it('renders the metadata grid, kinetic type at rest, and the reboot button scrolling to top', () => {
    const ref = { current: null } as RefObject<HTMLElement | null>;
    render(<Footer ref={ref} scrollY={0} />);
    expect(ref.current?.tagName).toBe('FOOTER');
    expect(screen.getByText('Owais Shaikh')).toBeTruthy();
    expect(screen.getByText('OPERATIONAL')).toBeTruthy();
    const kinetic = screen.getByText('OBSERVATORY').parentElement as HTMLElement;
    expect(kinetic.style.opacity).toBe('0');
    fireEvent.click(screen.getByText('SYSTEM.REBOOT_'));
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  it('derives kinetic opacity/offset from scroll progress of its container', () => {
    const scroller = document.createElement('div');
    Object.defineProperties(scroller, {
      scrollHeight: { value: 1000, configurable: true },
      clientHeight: { value: 100, configurable: true },
      scrollTop: { value: 765, configurable: true },
    });
    render(<Footer scrollContainerRef={{ current: scroller }} scrollY={0} />);
    const kinetic = screen.getByText('OBSERVATORY').parentElement as HTMLElement;
    // progress = 765/900 = 0.85 -> opacity (0.85-0.7)/0.2 = 0.75, y = 120 - 120*(0.10/0.25) = 72
    expect(Number(kinetic.style.opacity)).toBeCloseTo(0.75, 5);
    expect(kinetic.style.transform).toContain('72px');
    expect(Number.parseFloat(kinetic.style.letterSpacing)).toBeCloseTo(0.065, 5);
  });

  it('randomizes the ASCII core on its interval (200ms idle)', () => {
    vi.useFakeTimers();
    const { container } = render(<Footer scrollY={0} />);
    const coreSpans = () =>
      Array.from(container.querySelectorAll('span')).filter((s) => s.className.includes('bg-accent/20'));
    expect(coreSpans()).toHaveLength(3);
    expect(coreSpans().map((s) => s.textContent)).toEqual(['', '', '']);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    for (const span of coreSpans()) {
      expect(span.textContent).toMatch(/^.{6}$/);
    }
  });
});

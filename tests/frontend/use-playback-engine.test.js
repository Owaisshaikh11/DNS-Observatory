// @vitest-environment jsdom
/**
 * Characterization fixtures for app/src/hooks/usePlaybackEngine
 * (converted from .js in Phase 6, #25), pinned against unconverted
 * behavior (#14 Q32). Fake timers pin the 900ms/1800ms step delays.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import usePlaybackEngine from '../../app/src/hooks/usePlaybackEngine';
import { useTraceStore } from '../../app/src/stores/useTraceStore';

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

function renderPlayback(overrides = {}) {
  const props = {
    playbackState: 'PLAYING',
    activeStep: 0,
    setActiveStep: vi.fn(),
    isSlowMo: false,
    traceData: makeTrace(),
    edgesLength: 3,
    ...overrides,
  };
  const view = renderHook((p) => usePlaybackEngine(p), { initialProps: props });
  return { ...view, props };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1700000000000);
  useTraceStore.setState({ playbackState: 'IDLE', completedAt: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('usePlaybackEngine', () => {
  it('advances the step after 900ms in normal speed', () => {
    const { props } = renderPlayback({ activeStep: 1 });
    act(() => { vi.advanceTimersByTime(899); });
    expect(props.setActiveStep).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(props.setActiveStep).toHaveBeenCalledTimes(1);
    expect(props.setActiveStep).toHaveBeenCalledWith(2);
  });

  it('advances the step after 1800ms in slow motion', () => {
    const { props } = renderPlayback({ activeStep: 0, isSlowMo: true });
    act(() => { vi.advanceTimersByTime(1799); });
    expect(props.setActiveStep).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(props.setActiveStep).toHaveBeenCalledWith(1);
  });

  it('does nothing unless PLAYING with trace data and edges', () => {
    const paused = renderPlayback({ playbackState: 'PAUSED' });
    const noTrace = renderPlayback({ traceData: null });
    const noEdges = renderPlayback({ edgesLength: 0 });
    act(() => { vi.advanceTimersByTime(10000); });
    expect(paused.props.setActiveStep).not.toHaveBeenCalled();
    expect(noTrace.props.setActiveStep).not.toHaveBeenCalled();
    expect(noEdges.props.setActiveStep).not.toHaveBeenCalled();
  });

  it('completes with completedAt when the last step is reached (NOERROR -> COMPLETE)', () => {
    const { props } = renderPlayback({ activeStep: 3, edgesLength: 3 });
    const s = useTraceStore.getState();
    expect(s.playbackState).toBe('COMPLETE');
    expect(s.completedAt).toBe(1700000000000);
    expect(props.setActiveStep).not.toHaveBeenCalled();
  });

  it.each([
    ['NXDOMAIN', 'NXDOMAIN'],
    // Photographed wart: any other trace status is written into
    // playbackState verbatim (e.g. SERVFAIL/UNKNOWN from the wire).
    ['SERVFAIL', 'SERVFAIL'],
    ['', 'COMPLETE'],
  ])('maps trace status %j to playbackState %j at completion', (status, expected) => {
    renderPlayback({
      activeStep: 3,
      edgesLength: 3,
      traceData: makeTrace({ status }),
    });
    expect(useTraceStore.getState().playbackState).toBe(expected);
    expect(useTraceStore.getState().completedAt).toBe(1700000000000);
  });

  it('cancels the pending step when paused before the delay elapses', () => {
    const { rerender, props } = renderPlayback();
    rerender({ ...props, playbackState: 'PAUSED' });
    act(() => { vi.advanceTimersByTime(5000); });
    expect(props.setActiveStep).not.toHaveBeenCalled();
  });

  it('cancels the pending step on unmount', () => {
    const { unmount, props } = renderPlayback();
    unmount();
    act(() => { vi.advanceTimersByTime(5000); });
    expect(props.setActiveStep).not.toHaveBeenCalled();
  });
});

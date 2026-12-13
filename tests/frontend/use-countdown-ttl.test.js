// @vitest-environment jsdom
/**
 * Characterization fixtures for app/src/hooks/useCountdownTtl
 * (converted from .js in Phase 6, #25), pinned against unconverted
 * behavior (#14 Q32).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import useCountdownTtl from '../../app/src/hooks/useCountdownTtl';
import { useTraceStore } from '../../app/src/stores/useTraceStore';

const NOW = 1700000000000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  useTraceStore.setState({ completedAt: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useCountdownTtl', () => {
  it('returns 0 when no trace has completed', () => {
    const { result } = renderHook(() => useCountdownTtl());
    expect(result.current).toBe(0);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(result.current).toBe(0);
  });

  it('derives initial elapsed seconds from completedAt', () => {
    useTraceStore.setState({ completedAt: NOW - 65000 });
    const { result } = renderHook(() => useCountdownTtl());
    expect(result.current).toBe(65);
  });

  it('ticks once per second after completion', () => {
    useTraceStore.setState({ completedAt: NOW });
    const { result } = renderHook(() => useCountdownTtl());
    expect(result.current).toBe(0);
    act(() => { vi.advanceTimersByTime(999); });
    expect(result.current).toBe(0);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe(1);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(result.current).toBe(3);
  });

  it('resets when completedAt changes to a new completion', () => {
    useTraceStore.setState({ completedAt: NOW });
    const { result } = renderHook(() => useCountdownTtl());
    act(() => { vi.advanceTimersByTime(10000); });
    expect(result.current).toBe(10);
    act(() => {
      useTraceStore.setState({ completedAt: NOW + 10000 });
    });
    act(() => { vi.advanceTimersByTime(0); });
    expect(result.current).toBe(0);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(result.current).toBe(2);
  });

  it('clears its timers on unmount', () => {
    useTraceStore.setState({ completedAt: NOW });
    const { unmount } = renderHook(() => useCountdownTtl());
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

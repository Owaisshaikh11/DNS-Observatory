import { useEffect } from 'react';
import type { AnyTraceResult } from '../../shared/contracts';
import { useTraceStore } from '../stores/useTraceStore';
import type { PlaybackState } from '../stores/useTraceStore';

/** Inputs for the automated playback loop (store fields passed by the page). */
export interface PlaybackEngineOptions {
  playbackState: PlaybackState;
  activeStep: number;
  setActiveStep: (step: number) => void;
  isSlowMo: boolean;
  traceData: AnyTraceResult | null;
  edgesLength: number;
}

/**
 * Custom hook to run the automated animation playback logic for DNS trace steps.
 */
export default function usePlaybackEngine({
  playbackState,
  activeStep,
  setActiveStep,
  isSlowMo,
  traceData,
  edgesLength,
}: PlaybackEngineOptions): void {
  useEffect(() => {
    if (playbackState !== 'PLAYING' || !traceData || edgesLength === 0) return;

    if (activeStep >= edgesLength) {
      const finalStatus = traceData.status || 'COMPLETE';
      useTraceStore.setState({
        // Photographed wart: the trace status is written into
        // playbackState verbatim, so statuses beyond NOERROR/NXDOMAIN
        // (e.g. SERVFAIL from the wire) land there too, exactly as in
        // the JS hook. The cast only satisfies the PlaybackState union.
        playbackState: (finalStatus === 'NOERROR' ? 'COMPLETE' : finalStatus) as PlaybackState,
        completedAt: Date.now(),
      });
      return;
    }

    const delay = isSlowMo ? 1800 : 900;
    const timer = setTimeout(() => {
      setActiveStep(activeStep + 1);
    }, delay);

    return () => clearTimeout(timer);
  }, [playbackState, activeStep, isSlowMo, traceData, edgesLength, setActiveStep]);
}

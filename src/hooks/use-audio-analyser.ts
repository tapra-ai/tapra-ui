'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

/**
 * The single audio-input contract for every visual component in the library.
 *
 * Research-backed rules this enforces (all violated by ElevenLabs UI):
 *
 * - Audio is INJECTED: pass a MediaStream or a media element. This hook never
 *   decides what to capture; `useMicrophoneStream` (separate) is the opt-in
 *   convenience for mic capture, with correct cancellation and cleanup.
 * - Data lands in refs, read at rAF rate by the consumer — React state only
 *   carries `ready`/`error`, so a 60 fps analyser costs zero renders.
 * - One AudioContext per source, torn down exactly once, resume()d when the
 *   browser starts it suspended. No per-frame allocations.
 * - Callbacks are read through refs: an inline onError prop never tears the
 *   audio graph down.
 */

export interface AudioAnalyserBinding {
  /** Read frequency data (0-255 per bin) into `target`. Returns the bin count. */
  readFrequency: (target: Uint8Array<ArrayBuffer>) => number;
  /** Read time-domain samples (-1..1) into `target`. Returns the frame length. */
  readTimeDomain: (target: Float32Array<ArrayBuffer>) => number;
  /** Instantaneous RMS loudness in [0,1], computed on the last frame. */
  level: () => number;
  /** FFT size in use. */
  fftSize: number;
  /** The underlying AudioContext, for advanced routing. */
  context: AudioContext | null;
  /** The analyser node, null until ready. */
  node: AnalyserNode | null;
}

export interface UseAudioAnalyserOptions {
  fftSize?: number;
  smoothingTimeConstant?: number;
  minDecibels?: number;
  maxDecibels?: number;
}

/**
 * Bind an AnalyserNode to a MediaStream. Returns a stable binding object plus
 * reactive `ready`/`error` state. The binding object's identity never changes;
 * its methods no-op until the graph is connected.
 */
export function useStreamAnalyser(
  stream: MediaStream | null,
  {
    fftSize = 256,
    smoothingTimeConstant = 0.8,
    minDecibels,
    maxDecibels
  }: UseAudioAnalyserOptions = {}
): { binding: AudioAnalyserBinding; ready: boolean; error: Error | null } {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const graphRef = useRef<{
    context: AudioContext;
    analyser: AnalyserNode;
    source: MediaStreamAudioSourceNode;
    level: number;
    timeBuffer: Float32Array<ArrayBuffer> | null;
  } | null>(null);

  const binding = useMemo<AudioAnalyserBinding>(() => {
    // Reusable scratch buffers: visualizers read at rAF rate, so nothing may
    // allocate per frame. Sized for the largest valid fftSize and reused
    // regardless of the configured size (the analyser fills a prefix).
    const freqScratch = new Uint8Array(16384) as Uint8Array<ArrayBuffer>;
    const timeScratch = new Float32Array(32768) as Float32Array<ArrayBuffer>;
    return {
      readFrequency: (target) => {
        const analyser = graphRef.current?.analyser;
        if (!analyser) return 0;
        const bins = Math.min(target.length, analyser.frequencyBinCount);
        analyser.getByteFrequencyData(freqScratch);
        target.set(freqScratch.subarray(0, bins));
        return bins;
      },
      readTimeDomain: (target) => {
        const analyser = graphRef.current?.analyser;
        if (!analyser) return 0;
        const length = Math.min(target.length, analyser.fftSize);
        analyser.getFloatTimeDomainData(timeScratch);
        target.set(timeScratch.subarray(0, length));
        // Level is a free byproduct of a read the consumer already performs.
        let power = 0;
        for (let index = 0; index < length; index += 1) {
          power += timeScratch[index] * timeScratch[index];
        }
        const graph = graphRef.current;
        if (graph) graph.level = Math.sqrt(power / Math.max(1, length));
        return length;
      },
      level: () => graphRef.current?.level ?? 0,
      fftSize,
      get context() {
        return graphRef.current?.context ?? null;
      },
      get node() {
        return graphRef.current?.analyser ?? null;
      }
    };
  }, [fftSize]);

  useEffect(() => {
    if (!stream) {
      setReady(false);
      return;
    }
    let cancelled = false;
    let graph: NonNullable<typeof graphRef.current> | null = null;

    try {
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = fftSize;
      analyser.smoothingTimeConstant = smoothingTimeConstant;
      if (minDecibels !== undefined) analyser.minDecibels = minDecibels;
      if (maxDecibels !== undefined) analyser.maxDecibels = maxDecibels;
      const source = context.createMediaStreamSource(stream);
      source.connect(analyser);
      graph = { context, analyser, source, level: 0, timeBuffer: null };

      // A context created outside a direct user gesture starts suspended;
      // a suspended context never processes audio. resume() is cheap when running.
      if (context.state === 'suspended') {
        void context.resume().catch(() => undefined);
      }

      graphRef.current = graph;
      if (!cancelled) setReady(true);

      return () => {
        cancelled = true;
        source.disconnect();
        analyser.disconnect();
        graphRef.current = null;
        setReady(false);
        void context.close().catch(() => undefined);
      };
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Could not analyze audio.'));
      return () => {
        cancelled = true;
      };
    }
  }, [stream, fftSize, smoothingTimeConstant, minDecibels, maxDecibels]);

  return { binding, ready, error };
}

/**
 * Bind an analyser to a media element (audio/video). Uses
 * createMediaElementSource — note this routes the element's audio through the
 * graph, so the element must be CORS-clean or same-origin for analysis to
 * yield non-zero data (playback itself is unaffected).
 */
export function useElementAnalyser(
  element: HTMLMediaElement | null,
  options: UseAudioAnalyserOptions = {}
): { binding: AudioAnalyserBinding; ready: boolean; error: Error | null } {
  const [stream, setStream] = useState<MediaStream | null>(null);

  useEffect(() => {
    if (!element) {
      setStream(null);
      return;
    }
    // captureStream() gives us a stream without tapping into the element's own
    // output path — no double-audio, no CORS-tainted decode surprises.
    const media = element as HTMLMediaElement & {
      captureStream?: () => MediaStream;
      mozCaptureStream?: () => MediaStream;
    };
    const capture = media.captureStream ?? media.mozCaptureStream;
    if (!capture) {
      setStream(null);
      return;
    }
    try {
      setStream(capture.call(element));
    } catch {
      setStream(null);
    }
    return () => setStream(null);
  }, [element]);

  return useStreamAnalyser(stream, options);
}

export type MicPermission = 'idle' | 'prompting' | 'granted' | 'denied' | 'unsupported';

/**
 * Microphone capture as an opt-in, correctly lifecycled stream.
 *
 * - Cancellation-safe: if `active` flips off (or the component unmounts) while
 *   getUserMedia is still pending, the late stream is stopped immediately —
 *   no leaked mic indicator (a bug every competitor ships).
 * - The stream is stable across re-renders; constraints/deviceId changes
 *   re-acquire. Errors surface as state, never throw.
 */
export function useMicrophoneStream({
  active,
  deviceId,
  constraints
}: {
  active: boolean;
  deviceId?: string;
  constraints?: MediaTrackConstraints;
}): { stream: MediaStream | null; permission: MicPermission; error: Error | null } {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [permission, setPermission] = useState<MicPermission>('idle');
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!active) {
      setStream(null);
      setPermission('idle');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setPermission('unsupported');
      return;
    }
    let cancelled = false;
    let acquired: MediaStream | null = null;
    setPermission('prompting');
    setError(null);

    const audio: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...constraints,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {})
    };

    navigator.mediaDevices
      .getUserMedia({ audio })
      .then((media) => {
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        acquired = media;
        setStream(media);
        setPermission('granted');
      })
      .catch((cause) => {
        if (cancelled) return;
        setPermission('denied');
        setError(cause instanceof Error ? cause : new Error('Microphone access failed.'));
      });

    return () => {
      cancelled = true;
      acquired?.getTracks().forEach((track) => track.stop());
      acquired = null;
      setStream(null);
    };
    // constraints identity is the caller's responsibility (memoize object literals).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, deviceId, constraints]);

  return { stream, permission, error };
}

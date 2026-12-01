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
 * - Reads write directly into the caller's buffers. No per-frame allocations
 *   of any kind — not even a subarray view.
 * - One binding per component, one AudioContext per binding, torn down
 *   exactly once, resume()d when the browser starts it suspended (including
 *   after the first user gesture, which is when autoplay-blocked contexts
 *   are actually allowed to start). SHARE bindings: when several visuals
 *   need the same audio, hoist one useStreamAnalyser and pass its binding
 *   down — N visuals on one stream should never cost N AudioContexts, and
 *   browsers cap concurrent contexts far below what a busy page would burn.
 */

export interface AudioAnalyserBinding {
  /**
   * Read frequency data (0-255 per bin) into `target`. Returns the number of
   * bins written: `min(target.length, frequencyBinCount)`. Writes go DIRECTLY
   * into `target` — no intermediate copy, no allocation — per the Web Audio
   * truncation rule (a shorter array receives a truncated copy, excess
   * elements in a longer array stay untouched).
   */
  readFrequency: (target: Uint8Array<ArrayBuffer>) => number;
  /**
   * Read time-domain samples (-1..1) into `target`. Returns the number of
   * samples written: `min(target.length, fftSize)`. Same direct-write
   * contract as readFrequency. On engines without getFloatTimeDomainData
   * (pre-2021 Safari) falls back to byte data converted to float — slightly
   * quantized, still honest signal.
   */
  readTimeDomain: (target: Float32Array<ArrayBuffer>) => number;
  /**
   * Instantaneous RMS loudness in [0,1] of the current time-domain frame,
   * computed on demand: correct even when nothing else reads this frame —
   * components may rely on level() alone (the orb does). Independent of
   * readTimeDomain by design so the two never race for a buffer.
   */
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
  } | null>(null);

  const binding = useMemo<AudioAnalyserBinding>(() => {
    // THE zero-allocation contract: visualizers read at rAF rate, so nothing
    // in this object may allocate per frame. Reads go straight into the
    // caller's target — the Web Audio getters truncate or pad-tolerantly
    // fill whatever TypedArray they receive, so no intermediate scratch (and
    // no subarray view, itself a small allocation) exists anywhere. The one
    // scratch that does exist backs level(): it is created lazily, sized to
    // the graph, and reused for the lifetime of the binding.
    let levelScratch: Float32Array<ArrayBuffer> | null = null;
    let levelByteScratch: Uint8Array<ArrayBuffer> | null = null;
    const floatCapable =
      typeof AnalyserNode !== 'undefined' && 'getFloatTimeDomainData' in AnalyserNode.prototype;

    const readIntoTarget = (analyser: AnalyserNode, target: Float32Array<ArrayBuffer>): number => {
      if (floatCapable) {
        // Truncation is spec behavior: a shorter array receives the first
        // elements, excess elements of a longer array stay untouched.
        analyser.getFloatTimeDomainData(target);
        return Math.min(target.length, analyser.fftSize);
      }
      // Pre-2021 Safari: only byte time-domain data exists. Convert 0-255
      // back to the float waveform ((byte - 128) / 128); the quantization
      // noise (~0.4%) is far below what loudness visualizers resolve.
      const length = Math.min(target.length, analyser.fftSize);
      const scratch = levelByteScratch ?? new Uint8Array(Math.max(length, analyser.fftSize));
      levelByteScratch = scratch as Uint8Array<ArrayBuffer>;
      analyser.getByteTimeDomainData(scratch);
      for (let index = 0; index < length; index += 1) {
        target[index] = ((scratch[index] ?? 128) - 128) / 128;
      }
      return length;
    };

    return {
      readFrequency: (target) => {
        const analyser = graphRef.current?.analyser;
        if (!analyser) return 0;
        analyser.getByteFrequencyData(target);
        return Math.min(target.length, analyser.frequencyBinCount);
      },
      readTimeDomain: (target) => {
        const analyser = graphRef.current?.analyser;
        if (!analyser) return 0;
        return readIntoTarget(analyser, target);
      },
      level: () => {
        const analyser = graphRef.current?.analyser;
        if (!analyser) return 0;
        // Computed on demand over the FULL frame — never a byproduct of
        // whatever partial read a consumer happened to perform. The scratch
        // is exactly fftSize-long: reused every frame, allocated once.
        const length = analyser.fftSize;
        if (!levelScratch || levelScratch.length !== length) {
          levelScratch = new Float32Array(length) as Float32Array<ArrayBuffer>;
        }
        readIntoTarget(analyser, levelScratch);
        let power = 0;
        for (let index = 0; index < length; index += 1) {
          const sample = levelScratch[index] ?? 0;
          power += sample * sample;
        }
        return Math.sqrt(power / length);
      },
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
      setError(null);
      return;
    }
    let cancelled = false;
    // A fresh bind attempt always clears a stale failure: error state is
    // per-graph, and a sticky error from an older stream lying about the
    // current one is the silent-failure shape this hook exists to prevent.
    setError(null);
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
      graph = { context, analyser, source };

      // A context created outside a direct user gesture starts suspended,
      // and a suspended context never processes audio — the visualizer would
      // read zeros forever. resume() alone is NOT enough: when autoplay
      // policy is blocking, the promise stays pending until the next user
      // gesture. So while suspended we also listen for the first gesture
      // and retry; the listeners remove themselves the moment the context
      // is running (or on teardown — never leaked).
      const unlock = () => {
        if (context.state === 'suspended') {
          void context.resume().catch(() => undefined);
        }
      };
      if (context.state === 'suspended') {
        unlock();
        window.addEventListener('pointerdown', unlock);
        window.addEventListener('keydown', unlock);
        // Any resume() promise settles once the context reaches running —
        // including one resumed by a later retry — so this chain removes the
        // listeners exactly once, whichever gesture succeeds.
        const release = () => {
          window.removeEventListener('pointerdown', unlock);
          window.removeEventListener('keydown', unlock);
        };
        void context.resume().then(release, release);
      }

      graphRef.current = graph;
      if (!cancelled) setReady(true);

      return () => {
        cancelled = true;
        window.removeEventListener('pointerdown', unlock);
        window.removeEventListener('keydown', unlock);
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
 * Bind an analyser to a media element (audio/video).
 *
 * How: element.captureStream() produces a MediaStream of what the element
 * plays, then this composes into useStreamAnalyser. captureStream is the
 * honest route: playback output stays untouched (the element still sounds),
 * unlike createMediaElementSource, which hijacks the element's output into
 * the graph and leaves it silent unless the graph is re-connected to the
 * destination.
 *
 * Honest limits, both inherited from the platform:
 * - Cross-origin media without CORS headers yields a capture stream whose
 *   samples are MUTED (zeros) — playback sounds fine but analysis reads
 *   silence. No API can fix that; serve media with CORS or same-origin.
 * - captureStream is unsupported on very old engines (Safari < 15,
 *   iOS WKWebView before 2021); in that case `error` reports the platform
 *   truthfully instead of the binding silently never going ready.
 */
export function useElementAnalyser(
  element: HTMLMediaElement | null,
  options: UseAudioAnalyserOptions = {}
): { binding: AudioAnalyserBinding; ready: boolean; error: Error | null } {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [captureError, setCaptureError] = useState<Error | null>(null);

  useEffect(() => {
    if (!element) {
      setStream(null);
      setCaptureError(null);
      return;
    }
    const media = element as HTMLMediaElement & {
      captureStream?: () => MediaStream;
      mozCaptureStream?: () => MediaStream;
    };
    const capture = media.captureStream ?? media.mozCaptureStream;
    if (!capture) {
      setStream(null);
      setCaptureError(new Error('This browser cannot analyze media elements.'));
      return;
    }
    try {
      setStream(capture.call(element));
      setCaptureError(null);
    } catch (cause) {
      setStream(null);
      setCaptureError(cause instanceof Error ? cause : new Error('Could not capture media audio.'));
    }
    return () => setStream(null);
  }, [element]);

  const downstream = useStreamAnalyser(stream, options);
  // Capture-level failures (unsupported engine, capture threw) surface at
  // the same error channel consumers already read; a graph-level error
  // downstream wins when both exist — it is the failure closer to the user.
  return {
    binding: downstream.binding,
    ready: downstream.ready,
    error: downstream.error ?? captureError
  };
}

export type MicPermission = 'idle' | 'prompting' | 'granted' | 'denied' | 'unsupported';

/**
 * Microphone capture as an opt-in, correctly lifecycled stream.
 *
 * - Cancellation-safe: if `active` flips off (or the component unmounts) while
 *   getUserMedia is still pending, the late stream is stopped immediately —
 *   no leaked mic indicator (a bug every competitor ships).
 * - The stream is stable across re-renders; constraints/deviceId changes
 *   re-acquire. Errors surface as state, never throw, and a fresh attempt
 *   (including deactivation) always clears the previous error — failure
 *   state is per-attempt, never sticky.
 * - `denied` means the acquisition failed for ANY reason; inspect `error`
 *   (DOMException name) to distinguish a true permission refusal
 *   (NotAllowedError) from a missing or busy device (NotFoundError,
 *   NotReadableError).
 * - Device hotswap is NOT tracked: a mic unplugged mid-session ends its
 *   tracks, but this hook neither re-acquires nor flips state. Listen to
 *   track.onended / devicechange upstream and toggle `active` if your
 *   product needs follow-the-device behavior.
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
      setError(null);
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

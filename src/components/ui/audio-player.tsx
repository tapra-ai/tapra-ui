'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode
} from 'react';

import { cn } from '@/lib/utils';
import { clampValue, formatClock } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';
import {
  ScrubBar,
  ScrubBarProgress,
  ScrubBarThumb,
  ScrubBarTrack,
  ScrubBarRail
} from '@/components/ui/scrub-bar';
import { Waveform } from '@/components/ui/waveform';

/**
 * The composable audio player. Compound parts around one hidden media element:
 * compose only what a surface needs, from a bare play button to a full
 * waveform transport.
 *
 * Performance architecture (the reason this component family exists):
 * - The playhead NEVER re-renders React. A single rAF pump inside the root
 *   writes progress fills, thumb positions and time labels straight into the
 *   DOM through per-part ticker subscriptions. Discrete events (play, pause,
 *   ended, metadata, volume) are the only React state.
 * - Scrubbing composes with the pump instead of fighting it: while a drag is
 *   open the pump yields the playhead to the user's finger, the audio element
 *   follows live (cheap, no React), and exactly one commit happens on release.
 */

interface AudioPlayerContextValue {
  audio: HTMLAudioElement | null;
  playing: boolean;
  duration: number;
  playbackRate: number;
  muted: boolean;
  volume: number;
  error: boolean;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seekTo: (time: number) => void;
  setPlaybackRate: (rate: number) => void;
  setMuted: (muted: boolean) => void;
  setVolume: (volume: number) => void;
  /** Subscribe a per-frame ticker: fn(currentTime, duration). Unsubscribe on return. */
  subscribe: (ticker: (time: number, duration: number) => void) => () => void;
}

const AudioPlayerContext = createContext<AudioPlayerContextValue | null>(null);

export function useAudioPlayer(part = 'useAudioPlayer'): AudioPlayerContextValue {
  const context = useContext(AudioPlayerContext);
  if (!context) throw new Error(`${part} must be used inside <AudioPlayer>.`);
  return context;
}

export interface AudioPlayerProps extends HTMLAttributes<HTMLDivElement> {
  /** Media source URL. */
  src: string;
  /** MIME type hint for the source element. */
  type?: string;
  preload?: 'none' | 'metadata' | 'auto';
  /**
   * Text track sources (captions/subtitles) rendered as <track> children of
   * the audio element. Voice playback rarely ships captions — but when the
   * content has them, this is the honest way to attach them, and it keeps
   * the element accessible by construction rather than by suppression.
   */
  tracks?: Array<{
    src: string;
    kind?: 'subtitles' | 'captions' | 'descriptions' | 'chapters' | 'metadata';
    label: string;
    srcLang?: string;
    default?: boolean;
  }>;
  children?: ReactNode;
  onEnded?: () => void;
  onError?: () => void;
}

export function AudioPlayer({
  src,
  type,
  preload = 'metadata',
  tracks,
  className,
  children,
  onEnded,
  onError,
  ...props
}: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const tickersRef = useRef(new Set<(time: number, duration: number) => void>());
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setRateState] = useState(1);
  const [muted, setMutedState] = useState(false);
  const [volume, setVolumeState] = useState(1);
  const [error, setError] = useState(false);

  const endedStable = useStableCallback(() => onEnded?.());
  const errorStable = useStableCallback(() => onError?.());

  // The pump: one rAF loop for the whole player, running only while playing
  // (plus one settling frame after pause/seek). Per-frame work is a DOM write
  // per subscribed part — React never learns any of it.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let raf = 0;
    const pump = () => {
      const durationValue = Number.isFinite(audio.duration) ? audio.duration : 0;
      for (const ticker of tickersRef.current) ticker(audio.currentTime, durationValue);
      if (!audio.paused) raf = requestAnimationFrame(pump);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(pump);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(pump); // one settling frame
    };
    const onPlay = () => {
      setPlaying(true);
      start();
    };
    const onPause = () => {
      setPlaying(false);
      stop();
    };
    const onMetadata = () => {
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
      start();
    };
    const onEndedEvent = () => {
      setPlaying(false);
      stop();
      endedStable();
    };
    const onErrorEvent = () => {
      setError(true);
      errorStable();
    };
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('loadedmetadata', onMetadata);
    audio.addEventListener('durationchange', onMetadata);
    audio.addEventListener('ended', onEndedEvent);
    audio.addEventListener('error', onErrorEvent);
    audio.addEventListener('seeked', start);
    return () => {
      cancelAnimationFrame(raf);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('loadedmetadata', onMetadata);
      audio.removeEventListener('durationchange', onMetadata);
      audio.removeEventListener('ended', onEndedEvent);
      audio.removeEventListener('error', onErrorEvent);
      audio.removeEventListener('seeked', start);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [endedStable, errorStable, src]);

  const context = useMemo<AudioPlayerContextValue>(() => {
    const audio = audioRef.current;
    return {
      audio,
      playing,
      duration,
      playbackRate,
      muted,
      volume,
      error,
      play: () => void audioRef.current?.play().catch(() => undefined),
      pause: () => audioRef.current?.pause(),
      toggle: () => {
        const element = audioRef.current;
        if (!element) return;
        if (element.paused) void element.play().catch(() => undefined);
        else element.pause();
      },
      seekTo: (time) => {
        const element = audioRef.current;
        if (!element) return;
        const max = Number.isFinite(element.duration) ? element.duration : time;
        element.currentTime = clampValue(time, 0, Math.max(max, 0.01));
      },
      setPlaybackRate: (rate) => {
        const element = audioRef.current;
        if (!element) return;
        element.playbackRate = clampValue(rate, 0.25, 4);
        setRateState(element.playbackRate);
      },
      setMuted: (next) => {
        const element = audioRef.current;
        if (!element) return;
        element.muted = next;
        setMutedState(next);
      },
      setVolume: (next) => {
        const element = audioRef.current;
        if (!element) return;
        element.volume = clampValue(next, 0, 1);
        if (element.volume > 0) element.muted = false;
        setVolumeState(element.volume);
        setMutedState(element.muted);
      },
      subscribe: (ticker) => {
        tickersRef.current.add(ticker);
        return () => {
          tickersRef.current.delete(ticker);
        };
      }
    };
    // audioRef.current is read lazily inside the callbacks; state identity here
    // only shifts on discrete playback events.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, duration, playbackRate, muted, volume, error]);

  return (
    <AudioPlayerContext.Provider value={context}>
      <div
        data-slot='audio-player'
        data-playing={playing || undefined}
        data-error={error || undefined}
        className={cn('relative', className)}
        {...props}
      >
        {/* crossOrigin is deliberately NOT forced: sources without CORS headers
            still play (they just can't feed an analyser) — the ElevenLabs player
            gets this wrong and silently breaks playback for plain CDN audio.
            Caption tracks are opt-in through the tracks prop: voice playback
            rarely has them, and a fake empty track would be worse than none. */}
        {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- captions attach through the tracks prop when content has them */}
        <audio ref={audioRef} src={src} preload={preload}>
          {type ? <source src={src} type={type} /> : null}
          {tracks?.map((track) => (
            <track
              key={track.src}
              src={track.src}
              kind={track.kind ?? 'captions'}
              label={track.label}
              srcLang={track.srcLang}
              default={track.default}
            />
          ))}
        </audio>
        {children}
      </div>
    </AudioPlayerContext.Provider>
  );
}

/* ------------------------------------------------------------------------ */
/* Transport                                                                 */
/* ------------------------------------------------------------------------ */

export interface AudioPlayerButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  /** Content render prop: receive playing state. Defaults to the consumer's children. */
  children?: ReactNode | ((state: { playing: boolean }) => ReactNode);
}

export function AudioPlayerButton({
  children,
  onClick,
  className,
  ...props
}: AudioPlayerButtonProps) {
  const { playing, toggle } = useAudioPlayer('AudioPlayerButton');
  return (
    <button
      type='button'
      data-slot='audio-player-button'
      aria-label={playing ? 'Pause' : 'Play'}
      aria-pressed={playing}
      className={cn(
        'inline-flex size-9 items-center justify-center rounded-full transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50',
        className
      )}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) toggle();
      }}
      {...props}
    >
      {typeof children === 'function' ? children({ playing }) : children}
    </button>
  );
}

/* ------------------------------------------------------------------------ */
/* Progress                                                                  */
/* ------------------------------------------------------------------------ */

export interface AudioPlayerProgressProps extends HTMLAttributes<HTMLDivElement> {
  /** Keyboard step seconds. Default 1. */
  step?: number;
  /** Accessible label. Default "Seek". */
  label?: string;
  children?: ReactNode;
}

/**
 * The scrubbing transport. While the user drags, the pump yields the playhead
 * and the audio element follows the finger live; release seeks once.
 */
export function AudioPlayerProgress({
  step,
  label = 'Seek',
  className,
  children,
  ...props
}: AudioPlayerProgressProps) {
  const player = useAudioPlayer('AudioPlayerProgress');
  const [time, setTime] = useState(0);
  const draggingRef = useRef(false);
  // Mirror of position for the controlled ScrubBar value. Written only when
  // the pump runs outside a drag — rare enough that a state mirror is correct
  // here: the bar's own imperative writes cover everything inside a gesture.
  const timeRef = useRef(0);

  useEffect(() => {
    return player.subscribe((now) => {
      timeRef.current = now;
      if (!draggingRef.current) setTime(now);
    });
  }, [player]);

  return (
    <div data-slot='audio-player-progress' className={cn('flex-1', className)} {...props}>
      <ScrubBar
        duration={Math.max(player.duration, 0.01)}
        value={draggingRef.current ? timeRef.current : time}
        onScrub={(next) => {
          // The element follows the finger: precision feel, zero React cost.
          player.seekTo(next);
        }}
        onScrubStart={() => {
          draggingRef.current = true;
        }}
        onScrubEnd={(final) => {
          draggingRef.current = false;
          player.seekTo(final);
          setTime(final);
        }}
      >
        <ScrubBarTrack step={step} label={label}>
          {children ?? (
            <>
              <ScrubBarRail />
              <ScrubBarProgress />
              <ScrubBarThumb />
            </>
          )}
        </ScrubBarTrack>
      </ScrubBar>
    </div>
  );
}

/**
 * A waveform transport: the static waveform acts as the scrub rail, with the
 * progress tinting it. Peaks come pre-computed from the consumer (decode once
 * in an effect; computing them here would couple us to fetch + decode).
 */
export interface AudioPlayerWaveformProgressProps extends HTMLAttributes<HTMLDivElement> {
  /** Peak magnitudes in [0,1]. */
  peaks: number[];
  step?: number;
  label?: string;
  height?: number | string;
}

export function AudioPlayerWaveformProgress({
  peaks,
  step,
  label = 'Seek',
  height = 64,
  className,
  ...props
}: AudioPlayerWaveformProgressProps) {
  const player = useAudioPlayer('AudioPlayerWaveformProgress');
  const [time, setTime] = useState(0);
  const draggingRef = useRef(false);
  const timeRef = useRef(0);

  useEffect(() => {
    return player.subscribe((now) => {
      timeRef.current = now;
      if (!draggingRef.current) setTime(now);
    });
  }, [player]);

  return (
    <div data-slot='audio-player-waveform-progress' className={cn('flex-1', className)} {...props}>
      <ScrubBar
        duration={Math.max(player.duration, 0.01)}
        value={draggingRef.current ? timeRef.current : time}
        onScrub={(next) => player.seekTo(next)}
        onScrubStart={() => {
          draggingRef.current = true;
        }}
        onScrubEnd={(final) => {
          draggingRef.current = false;
          player.seekTo(final);
          setTime(final);
        }}
        className='block'
      >
        <ScrubBarTrack step={step} label={label} className='h-auto'>
          <div className='pointer-events-none relative' style={{ height }}>
            <Waveform
              data={peaks}
              height='100%'
              fadeEdges={false}
              className='text-muted-foreground'
            />
            <ScrubBarProgress className='bg-primary/25 inset-y-0 h-auto' />
            <ScrubBarThumb />
          </div>
        </ScrubBarTrack>
      </ScrubBar>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Readouts                                                                  */
/* ------------------------------------------------------------------------ */

export interface AudioPlayerTimeProps extends HTMLAttributes<HTMLSpanElement> {
  format?: (seconds: number) => string;
}

/** Current time, written imperatively by the pump — no React renders. */
export function AudioPlayerTime({
  format = formatClock,
  className,
  ...props
}: AudioPlayerTimeProps) {
  const player = useAudioPlayer('AudioPlayerTime');
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    return player.subscribe((now) => {
      if (spanRef.current) spanRef.current.textContent = format(now);
    });
  }, [player, format]);

  return (
    <span
      data-slot='audio-player-time'
      ref={spanRef}
      dir='ltr'
      className={cn('text-xs text-muted-foreground tabular-nums', className)}
      {...props}
    >
      {format(0)}
    </span>
  );
}

export function AudioPlayerDuration({
  format = formatClock,
  className,
  ...props
}: AudioPlayerTimeProps) {
  const { duration } = useAudioPlayer('AudioPlayerDuration');
  return (
    <span
      data-slot='audio-player-duration'
      dir='ltr'
      className={cn('text-xs text-muted-foreground tabular-nums', className)}
      {...props}
    >
      {duration > 0 ? format(duration) : '--:--'}
    </span>
  );
}

/* ------------------------------------------------------------------------ */
/* Rate and volume                                                           */
/* ------------------------------------------------------------------------ */

export interface AudioPlayerSpeedProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  speeds?: readonly number[];
}

/** Cycles playback rates. The rate is physical too: label always dir=ltr. */
export function AudioPlayerSpeed({
  speeds = [0.5, 1, 1.25, 1.5, 2],
  className,
  children,
  onClick,
  ...props
}: AudioPlayerSpeedProps) {
  const { playbackRate, setPlaybackRate } = useAudioPlayer('AudioPlayerSpeed');
  return (
    <button
      type='button'
      data-slot='audio-player-speed'
      aria-label={`Playback speed ${playbackRate}x`}
      dir='ltr'
      className={cn(
        'inline-flex h-7 items-center justify-center rounded-md px-2 text-xs font-medium tabular-nums transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
        className
      )}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        const index = speeds.indexOf(playbackRate);
        const next = speeds[(index + 1) % speeds.length] ?? 1;
        setPlaybackRate(next);
      }}
      {...props}
    >
      {children ?? `${playbackRate}x`}
    </button>
  );
}

export interface AudioPlayerVolumeProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
}

/**
 * Volume control shell: the consumer composes a mute button and slider inside.
 * Writes go straight to the element; React mirrors discretely.
 */
export function AudioPlayerVolume({ className, children, ...props }: AudioPlayerVolumeProps) {
  return (
    <div
      data-slot='audio-player-volume'
      className={cn('flex items-center gap-2', className)}
      {...props}
    >
      {children}
    </div>
  );
}

export interface AudioPlayerMuteButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  children?: ReactNode | ((state: { muted: boolean }) => ReactNode);
}

export function AudioPlayerMuteButton({
  children,
  className,
  onClick,
  ...props
}: AudioPlayerMuteButtonProps) {
  const { muted, volume, setMuted } = useAudioPlayer('AudioPlayerMuteButton');
  const silent = muted || volume === 0;
  return (
    <button
      type='button'
      data-slot='audio-player-mute'
      aria-label={silent ? 'Unmute' : 'Mute'}
      aria-pressed={silent}
      className={cn(
        'inline-flex size-8 items-center justify-center rounded-md transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
        className
      )}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) setMuted(!silent);
      }}
      {...props}
    >
      {typeof children === 'function' ? children({ muted: silent }) : children}
    </button>
  );
}

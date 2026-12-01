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
import { Pause, Play } from 'lucide-react';

import { cn } from '@/lib/utils';
import { clamp01, clampValue, formatClock, formatTimePosition } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';
import {
  ScrubBar,
  ScrubBarBuffered,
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
 *   DOM through per-part ticker subscriptions. React state commits on gesture
 *   END or discrete events only: play, pause, ended, metadata, drag release,
 *   key presses. (The ElevenLabs player setStates its whole context every
 *   animation frame — the exact flaw this architecture exists to avoid.)
 * - Keyboard input is discrete input: arrows/Home/End commit immediately
 *   against the LIVE media time, intercepted in capture phase so the bar's
 *   rendered position (stale by design) is never the baseline for a jump.
 * - Scrubbing composes with the pump instead of fighting it: while a drag is
 *   open the pump yields the playhead to the user's finger, the audio element
 *   follows live (cheap, no React), and exactly one commit happens on release.
 *
 * Playback semantics:
 * - One sound at a time: players join an audio-focus group, and a player that
 *   starts pauses every other member — the behavior phones and every pro
 *   audio surface already taught users. Opt out per instance with
 *   `exclusive={false}` (background beds, layered sound).
 * - Playback is an intention, not a moment: if the user swaps `src` while
 *   playing, the new source keeps playing. Playback rate survives source
 *   swaps (media elements reset it to defaultPlaybackRate on every load —
 *   the ElevenLabs player re-applies it per track for the same reason).
 * - Errors are retried, not wedged: pressing play after a load failure
 *   reloads the resource instead of re-failing on the dead one.
 * - No crossOrigin is forced on the element: sources without CORS headers
 *   still play (they just can't feed an analyser). The ElevenLabs player
 *   gets this wrong and silently breaks playback for plain CDN audio.
 */

interface AudioPlayerContextValue {
  audio: HTMLAudioElement | null;
  playing: boolean;
  /** True while playback is starved of data with the intent to play. */
  buffering: boolean;
  duration: number;
  playbackRate: number;
  muted: boolean;
  volume: number;
  /** The element's MediaError, or null. Retrying play reloads the resource. */
  error: MediaError | null;
  /** Seconds of media already local ahead of the playhead (buffered end). */
  bufferedTime: number;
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

/**
 * The audio-focus group: every exclusive player that starts pauses the rest.
 * Module-level because the group spans independent React trees; copy-paste
 * registries accept that separate copies of this file form separate groups.
 */
const focusGroup = new Set<HTMLAudioElement>();

export interface AudioPlayerProps extends HTMLAttributes<HTMLDivElement> {
  /** Media source URL. */
  src: string;
  preload?: 'none' | 'metadata' | 'auto';
  /** Start playback on mount, subject to browser autoplay policy. Default false. */
  autoPlay?: boolean;
  /**
   * Join the audio-focus group: starting this player pauses every other
   * exclusive player on the page, and theirs pause this one. Default true.
   */
  exclusive?: boolean;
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
  /** Accessible group label. Default "Audio player". */
  label?: string;
  children?: ReactNode;
  onEnded?: () => void;
  onError?: () => void;
}

export function AudioPlayer({
  src,
  preload = 'metadata',
  autoPlay = false,
  exclusive = true,
  tracks,
  label = 'Audio player',
  className,
  children,
  onEnded,
  onError,
  ...props
}: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const tickersRef = useRef(new Set<(time: number, duration: number) => void>());
  /** Playback is an intention: it survives source swaps and dies on pause/ended/error. */
  const playIntentRef = useRef(autoPlay);
  /** The pending play() promise, so pause can re-assert itself after it resolves. */
  const playPromiseRef = useRef<Promise<void> | null>(null);
  /** Rate mirror immune to the element resetting playbackRate on every load. */
  const playbackRateRef = useRef(1);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setRateState] = useState(1);
  const [muted, setMutedState] = useState(false);
  const [volume, setVolumeState] = useState(1);
  const [error, setError] = useState<MediaError | null>(null);
  const [bufferedTime, setBufferedTime] = useState(0);

  const endedStable = useStableCallback(() => onEnded?.());
  const errorStable = useStableCallback(() => onError?.());

  // The pump: one rAF loop for the whole player, running only while playing
  // (plus one settling frame after pause/seek). Per-frame work is a DOM write
  // per subscribed part — React never learns any of it.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let raf = 0;
    let bufferingTimer = 0;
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
      // Playback affirmed: re-assert the intention. This matters across
      // source swaps — the reload fires a transient pause (killing the
      // intent) before the element audibly starts on the new source.
      playIntentRef.current = true;
      setPlaying(true);
      setError(null);
      // Audio focus: a starting exclusive player pauses the rest of the group.
      if (focusGroup.has(audio)) {
        for (const other of focusGroup) {
          if (other !== audio) other.pause();
        }
      }
      start();
    };
    const onPause = () => {
      // A source reload queues a pause notification that can arrive AFTER
      // playback already resumed — observable as a pause event while the
      // element reports paused=false. That one is a ghost: mirror the
      // element's truth, not the event's ordering.
      if (!audio.paused) return;
      // Every genuine pause kills the intention — explicit, focus-stolen or
      // external — so a player paused by anything never resurrects later.
      playIntentRef.current = false;
      setPlaying(false);
      setBuffering(false);
      window.clearTimeout(bufferingTimer);
      stop();
    };
    // Buffering is only meaningful against the intent to play: a starved
    // paused element is just a paused element, not a loading one. The seeking
    // guard keeps live-scrub drags from flickering the spinner — every seek
    // briefly starves the element, and that starvation is the gesture's own
    // doing, not the network's. The debounce keeps healthy startup invisible:
    // engines fire a token waiting at every play() even with data ready, and
    // a spinner that shows and hides inside 100ms is noise, not feedback.
    const onWaiting = () => {
      if (!playIntentRef.current || audio.seeking) return;
      window.clearTimeout(bufferingTimer);
      bufferingTimer = window.setTimeout(() => {
        if (playIntentRef.current) setBuffering(true);
      }, 120);
    };
    const onFed = () => {
      window.clearTimeout(bufferingTimer);
      setBuffering(false);
    };
    const onMetadata = () => {
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
      start();
    };
    const onEndedEvent = () => {
      playIntentRef.current = false;
      setPlaying(false);
      setBuffering(false);
      stop();
      endedStable();
    };
    const onErrorEvent = () => {
      playIntentRef.current = false;
      setPlaying(false);
      setBuffering(false);
      setError(audio.error);
      errorStable();
    };
    // A replaced source empties the element WITHOUT firing pause: mirror the
    // reset or the transport would keep showing the dead resource's state.
    const onEmptied = () => {
      setPlaying(false);
      setBuffering(false);
      setDuration(0);
      setBufferedTime(0);
      setError(null);
    };
    // Buffered end: read the trailing range — the download ahead of the
    // playhead. Chunked media events only, so a React mirror is honest here.
    const onProgress = () => {
      const { buffered } = audio;
      setBufferedTime(buffered.length > 0 ? buffered.end(buffered.length - 1) : 0);
    };
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('playing', onFed);
    audio.addEventListener('canplay', onFed);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('loadedmetadata', onMetadata);
    audio.addEventListener('durationchange', onMetadata);
    audio.addEventListener('ended', onEndedEvent);
    audio.addEventListener('error', onErrorEvent);
    audio.addEventListener('emptied', onEmptied);
    audio.addEventListener('seeked', start);
    audio.addEventListener('progress', onProgress);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(bufferingTimer);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('playing', onFed);
      audio.removeEventListener('canplay', onFed);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('loadedmetadata', onMetadata);
      audio.removeEventListener('durationchange', onMetadata);
      audio.removeEventListener('ended', onEndedEvent);
      audio.removeEventListener('error', onErrorEvent);
      audio.removeEventListener('emptied', onEmptied);
      audio.removeEventListener('seeked', start);
      audio.removeEventListener('progress', onProgress);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [endedStable, errorStable, src]);

  // Audio-focus membership. Exclusive players pause and are paused;
  // non-exclusive ones live outside the group entirely.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !exclusive) return;
    focusGroup.add(audio);
    return () => {
      focusGroup.delete(audio);
    };
  }, [exclusive]);

  // Source swaps: mutating the src attribute re-runs resource selection on
  // every modern engine (verified against Chromium), so no explicit load() —
  // which would double the fetch. The reload resets playbackRate to
  // defaultPlaybackRate (re-applied from the mirror; defaultPlaybackRate
  // itself already survives), and a playing user intention carries over to
  // the new source: swapping what plays never pauses FOR the user.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = playbackRateRef.current;
    if (playIntentRef.current) {
      const promise = audio.play();
      playPromiseRef.current = promise ?? null;
      promise?.catch(() => undefined);
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [src]);

  const context = useMemo<AudioPlayerContextValue>(() => {
    const playMedia = () => {
      const element = audioRef.current;
      if (!element) return;
      playIntentRef.current = true;
      // Error retry: a failed resource re-fails forever without a reload.
      if (element.error) element.load();
      const promise = element.play();
      playPromiseRef.current = promise ?? null;
      // Interruptions (a pause racing the play) are normal media life, not
      // failures — real failures surface through the error event instead.
      promise?.catch(() => undefined);
    };
    const pauseMedia = () => {
      const element = audioRef.current;
      if (!element) return;
      playIntentRef.current = false;
      element.pause();
      // A pause that lands mid-play() can lose the race on older engines:
      // re-assert it once the play resolves so paused always wins the intent.
      const pending = playPromiseRef.current;
      if (pending) {
        void pending.then(
          () => {
            if (!playIntentRef.current) element.pause();
          },
          () => undefined
        );
      }
    };
    return {
      // Lazy getter: the memo computes before the first ref attachment, so a
      // plain `audioRef.current` snapshot would be null until the first
      // playback event re-rendered the context.
      get audio() {
        return audioRef.current;
      },
      playing,
      buffering,
      duration,
      playbackRate,
      muted,
      volume,
      error,
      bufferedTime,
      play: playMedia,
      pause: pauseMedia,
      toggle: () => {
        const element = audioRef.current;
        if (!element) return;
        if (element.paused) playMedia();
        else pauseMedia();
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
        const next = clampValue(rate, 0.25, 4);
        element.playbackRate = next;
        // defaultPlaybackRate survives load(): the rate sticks across source
        // swaps without waiting for the src effect to re-apply it.
        element.defaultPlaybackRate = next;
        playbackRateRef.current = next;
        setRateState(next);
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
  }, [playing, buffering, duration, playbackRate, muted, volume, error, bufferedTime]);

  return (
    <AudioPlayerContext.Provider value={context}>
      <div
        data-slot='audio-player'
        data-playing={playing || undefined}
        data-buffering={buffering || undefined}
        data-error={error ? true : undefined}
        role='group'
        aria-label={label}
        className={cn('relative', className)}
        {...props}
      >
        {/* Captions attach through the tracks prop when content has them:
            voice playback rarely ships any, and a fake empty track would be
            worse than none. The src attribute (not a <source> child) is
            deliberate: attribute mutations re-run resource selection, and
            load errors propagate to the media element itself — <source>
            children do neither reliably. */}
        {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- captions attach through the tracks prop when content has them */}
        <audio ref={audioRef} src={src} preload={preload} className='hidden'>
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
/* Imperative playhead — shared by both scrub transports                     */
/* ------------------------------------------------------------------------ */

/**
 * The playhead position flows to the bar WITHOUT React: the pump's ticker
 * writes width/left/aria straight onto the slotted nodes, exactly like
 * ScrubBar's own drag writer. React state (`committed`) updates only on
 * discrete input — gesture end, key presses — which the contract permits,
 * and it exists so the bar's aria and post-gesture baseline stay truthful.
 *
 * Keyboard input is intercepted in capture phase: arrows/Home/End commit
 * immediately from the LIVE media time. The bar's own key handler reads its
 * rendered value, which is intentionally stale — letting it answer would
 * jump the playhead backwards on the first arrow of every playback.
 *
 * The position announcement is the bar's own contract: aria-valuetext goes
 * through the same formatValueText the ScrubBar speaks ("0:42 of 2:15" by
 * default), mirrored through a ref because the pump's ticker subscribed
 * once — a stale formatter closure would quietly fork the contract.
 */
function useImperativePlayhead(
  step: number,
  formatValueText: (time: number, duration: number) => string
) {
  const player = useAudioPlayer('AudioPlayerProgress');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const timeRef = useRef(0);
  const formatRef = useRef(formatValueText);
  formatRef.current = formatValueText;
  const slotsRef = useRef<{
    progress: HTMLElement | null;
    thumb: HTMLElement | null;
    track: HTMLElement | null;
  }>({ progress: null, thumb: null, track: null });
  const [committed, setCommitted] = useState(0);

  const writePlayhead = (now: number, durationValue: number) => {
    const root = rootRef.current;
    if (!root) return;
    const slots = slotsRef.current;
    // Slot nodes are stable for the composition's lifetime; re-resolve only
    // when missing or disconnected (custom children can swap them).
    if (!slots.progress?.isConnected) {
      slots.progress = root.querySelector('[data-slot=scrub-bar-progress]');
    }
    if (!slots.thumb?.isConnected) {
      slots.thumb = root.querySelector('[data-slot=scrub-bar-thumb]');
    }
    if (!slots.track?.isConnected) {
      slots.track = root.querySelector('[data-slot=scrub-bar-track]');
    }
    const ratio = clamp01(now / Math.max(durationValue, 0.01));
    const percent = `${ratio * 100}%`;
    if (slots.progress) slots.progress.style.width = percent;
    if (slots.thumb) slots.thumb.style.left = percent;
    if (slots.track) {
      slots.track.setAttribute('aria-valuenow', now.toFixed(2));
      slots.track.setAttribute('aria-valuetext', formatRef.current(now, durationValue));
    }
  };

  useEffect(() => {
    return player.subscribe((now, durationValue) => {
      timeRef.current = now;
      // While a drag is open the user's finger owns the playhead; the pump
      // keeps ticking for the time readouts but yields the bar itself.
      if (!draggingRef.current) writePlayhead(now, durationValue);
    });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [player]);

  /**
   * All key handling for the scrub surface, attached to the track in capture
   * phase. Same-element capture listeners run before the track's own bubble
   * keydown, so seek keys can be intercepted and suppressed: the bar's own
   * handler reads its rendered position, which is intentionally stale — letting
   * it answer would jump the playhead backwards on the first arrow of every
   * playback. Space is inert on the bar, so it passes through unsuppressed.
   *
   * The step baseline is the element's LIVE currentTime, not a tick-fed ref:
   * key auto-repeat outruns the pump's settling frames, so a ref baseline
   * collapses rapid arrows into one step — while audio.currentTime is
   * synchronous truth, already advanced by the seek of the previous press.
   */
  const handleTrackKeyCapture = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Space on the scrub surface toggles playback — the native media control
    // behavior users already know. preventDefault stops the page scroll.
    if (event.key === ' ') {
      event.preventDefault();
      player.toggle();
      return;
    }
    const track = event.currentTarget as HTMLElement;
    if (track.getAttribute('aria-disabled') === 'true') return;
    const stride = event.shiftKey ? step * 5 : step;
    const durationValue = Math.max(player.duration, 0.01);
    const element = player.audio;
    const current =
      element && Number.isFinite(element.currentTime) ? element.currentTime : timeRef.current;
    let next: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      next = Math.max(0, current - stride);
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      next = Math.min(durationValue, current + stride);
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = durationValue;
    }
    if (next === null) return;
    // Discrete input commits immediately — exactly like a click.
    event.preventDefault();
    event.stopPropagation();
    player.seekTo(next);
    writePlayhead(next, durationValue);
    setCommitted(next);
  };

  return {
    player,
    rootRef,
    draggingRef,
    committed,
    setCommitted,
    writePlayhead,
    handleTrackKeyCapture
  };
}

/* ------------------------------------------------------------------------ */
/* Transport                                                                 */
/* ------------------------------------------------------------------------ */

export interface AudioPlayerButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  /** Content render prop: receive playback state. Defaults to play/pause icons. */
  children?:
    | ReactNode
    | ((state: { playing: boolean; buffering: boolean; error: boolean }) => ReactNode);
}

export function AudioPlayerButton({
  children,
  onClick,
  className,
  ...props
}: AudioPlayerButtonProps) {
  const { playing, buffering, error, toggle } = useAudioPlayer('AudioPlayerButton');
  // The spinner means "you asked for sound and it isn't here yet": buffering
  // against playback intent, exactly the state the pump computes.
  const loading = buffering && !error;
  const content =
    typeof children === 'function'
      ? children({ playing, buffering: loading, error: error !== null })
      : (children ??
        (playing ? (
          <Pause className='size-4' fill='currentColor' aria-hidden='true' />
        ) : (
          <Play className='size-4' fill='currentColor' aria-hidden='true' />
        )));
  return (
    <button
      type='button'
      data-slot='audio-player-button'
      data-playing={playing || undefined}
      data-buffering={loading || undefined}
      aria-label={playing ? 'Pause' : 'Play'}
      aria-pressed={playing}
      aria-busy={loading || undefined}
      className={cn(
        'relative inline-flex size-9 items-center justify-center rounded-full transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50',
        // A 36px circle is the right visual size for a transport, but a finger
        // is not 36px: the hit area extends 2px past the box in every direction
        // (40px effective) via the pseudo-element — the same invisible-growth
        // idiom ScrubBarTrack uses for its rail. Layout and the focus ring
        // keep the tight box; only the press zone grows.
        'before:absolute before:-inset-0.5 before:rounded-full before:content-[""]',
        className
      )}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) toggle();
      }}
      {...props}
    >
      <span
        aria-hidden='true'
        className={cn(
          'inline-flex items-center justify-center transition-opacity',
          loading && 'opacity-0'
        )}
      >
        {content}
      </span>
      {loading ? (
        <span className='absolute inset-0 flex items-center justify-center' aria-hidden='true'>
          {/* currentColor throughout: the button may carry any fill (primary,
              outline, ghost) and the spinner belongs to its text color. */}
          <span
            data-slot='audio-player-spinner'
            className='size-3.5 animate-spin rounded-full border-2 border-current/20 border-t-current motion-reduce:animate-none motion-reduce:opacity-60'
          />
        </span>
      ) : null}
    </button>
  );
}

/* ------------------------------------------------------------------------ */
/* Progress                                                                  */
/* ------------------------------------------------------------------------ */

export interface AudioPlayerProgressProps extends HTMLAttributes<HTMLDivElement> {
  /** Keyboard step seconds. Default 1 (shift multiplies by 5). */
  step?: number;
  /** Accessible label. Default "Seek". */
  label?: string;
  /**
   * Screen-reader phrasing of the position — "0:42 of 2:15" by default
   * (voice-core formatTimePosition). Shared by pump ticks, drags and key
   * commits alike; override to localize or rephrase.
   */
  formatValueText?: (time: number, duration: number) => string;
  children?: ReactNode;
}

/**
 * The scrubbing transport. While the user drags, the pump yields the playhead
 * and the audio element follows the finger live; release seeks once. The
 * playhead itself never re-renders: positions are written into the bar's
 * slotted nodes by the pump, and React learns positions only on release.
 * Disabled until a finite duration exists — scrubbing an unknown or
 * never-ending stream is a wrong answer, not a best effort.
 */
export function AudioPlayerProgress({
  step = 1,
  label = 'Seek',
  formatValueText = formatTimePosition,
  className,
  children,
  ...props
}: AudioPlayerProgressProps) {
  const {
    player,
    rootRef,
    draggingRef,
    committed,
    setCommitted,
    writePlayhead,
    handleTrackKeyCapture
  } = useImperativePlayhead(step, formatValueText);
  const disabled = !Number.isFinite(player.duration) || player.duration <= 0;

  return (
    <div
      data-slot='audio-player-progress'
      ref={rootRef}
      className={cn('flex-1', className)}
      {...props}
    >
      <ScrubBar
        duration={Math.max(player.duration, 0.01)}
        value={committed}
        disabled={disabled}
        formatValueText={formatValueText}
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
          writePlayhead(final, Math.max(player.duration, 0.01));
          setCommitted(final);
        }}
      >
        <ScrubBarTrack step={step} label={label} onKeyDownCapture={handleTrackKeyCapture}>
          {children ?? (
            <>
              <ScrubBarRail />
              <ScrubBarBuffered time={player.bufferedTime} />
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
  /** Keyboard step seconds. Default 1 (shift multiplies by 5). */
  step?: number;
  /** Accessible label. Default "Seek". */
  label?: string;
  /** Position phrasing for aria-valuetext. Default "0:42 of 2:15" (voice-core formatTimePosition). */
  formatValueText?: (time: number, duration: number) => string;
  height?: number | string;
}

export function AudioPlayerWaveformProgress({
  peaks,
  step = 1,
  label = 'Seek',
  formatValueText = formatTimePosition,
  height = 64,
  className,
  ...props
}: AudioPlayerWaveformProgressProps) {
  const {
    player,
    rootRef,
    draggingRef,
    committed,
    setCommitted,
    writePlayhead,
    handleTrackKeyCapture
  } = useImperativePlayhead(step, formatValueText);
  const disabled = !Number.isFinite(player.duration) || player.duration <= 0;

  return (
    <div
      data-slot='audio-player-waveform-progress'
      ref={rootRef}
      className={cn('flex-1', className)}
      {...props}
    >
      <ScrubBar
        duration={Math.max(player.duration, 0.01)}
        value={committed}
        disabled={disabled}
        formatValueText={formatValueText}
        onScrub={(next) => player.seekTo(next)}
        onScrubStart={() => {
          draggingRef.current = true;
        }}
        onScrubEnd={(final) => {
          draggingRef.current = false;
          player.seekTo(final);
          writePlayhead(final, Math.max(player.duration, 0.01));
          setCommitted(final);
        }}
        className='block'
      >
        <ScrubBarTrack
          step={step}
          label={label}
          className='h-auto'
          onKeyDownCapture={handleTrackKeyCapture}
        >
          <div className='pointer-events-none relative' style={{ height }}>
            <Waveform
              data={peaks}
              height='100%'
              fadeEdges={false}
              className='text-muted-foreground'
            />
            {/* The fill overlays the full waveform height, so it opts out of
                the rail centering the base classes carry: inset-y-0 replaces
                top-1/2, h-auto replaces h-1, and translate-y-0 cancels the
                -translate-y-1/2 that would drag a full-height fill halfway
                off the top. The thumb keeps the base centering — the inner
                div is the positioning context, so the dot sits mid-waveform. */}
            <ScrubBarProgress className='bg-primary/25 inset-y-0 h-auto translate-y-0' />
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
  /** Count down instead of up: time remaining rather than time elapsed. */
  showRemaining?: boolean;
}

/** Current time, written imperatively by the pump — no React renders. */
export function AudioPlayerTime({
  format = formatClock,
  showRemaining = false,
  className,
  ...props
}: AudioPlayerTimeProps) {
  const player = useAudioPlayer('AudioPlayerTime');
  const spanRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    return player.subscribe((now, durationValue) => {
      if (!spanRef.current) return;
      spanRef.current.textContent = showRemaining
        ? `-${format(Math.max(0, durationValue - now))}`
        : format(now);
    });
  }, [player, format, showRemaining]);

  return (
    <span
      data-slot='audio-player-time'
      ref={spanRef}
      dir='ltr'
      className={cn('text-xs text-muted-foreground tabular-nums', className)}
      {...props}
    >
      {showRemaining && player.duration > 0 ? `-${format(player.duration)}` : format(0)}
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

/**
 * Cycles playback rates. Rates off the menu (set imperatively) still cycle
 * sanely: the next rate is the smallest speed above the current one, so a
 * 1.1x rate steps to 1.25x rather than teleporting to the list head.
 * The rate is physical too: label always dir=ltr.
 */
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
      aria-label={`Playback speed: ${playbackRate}x. Activate to change.`}
      dir='ltr'
      className={cn(
        'relative inline-flex h-7 items-center justify-center rounded-md px-2 text-xs font-medium tabular-nums transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
        // The pill reads compact at 28px tall, but the press zone is not: the
        // hit area extends past the box (≥40px tall, ≥37px wide at the default
        // one-digit label) via the pseudo-element — see ScrubBarTrack's rail
        // for the same invisible-growth idiom. Only the grab zone grows.
        'before:absolute before:inset-x-[-4px] before:inset-y-[-6px] before:rounded-lg before:content-[""]',
        className
      )}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        const ordered = speeds.toSorted((a, b) => a - b);
        const next = ordered.find((speed) => speed > playbackRate + 0.001) ?? ordered[0] ?? 1;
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
        'relative inline-flex size-8 items-center justify-center rounded-md transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
        // 32px is the right visual weight beside a slim volume rail; the press
        // zone is not: the hit area extends 4px past the box in every direction
        // (40px effective) via the pseudo-element — the invisible-growth idiom
        // ScrubBarTrack uses for its rail. Only the grab zone grows.
        'before:absolute before:-inset-1 before:rounded-lg before:content-[""]',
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

export interface AudioPlayerVolumeSliderProps extends HTMLAttributes<HTMLDivElement> {
  /** Keyboard step as a volume fraction. Default 0.05 (shift multiplies by 5). */
  step?: number;
  /** Accessible label. Default "Volume". */
  label?: string;
}

/**
 * The volume scrubber. Drags write the gain straight into the element per
 * pointermove — audible feedback is the feedback — while React learns the
 * level once, on release. Keys commit per press, so their baseline is always
 * the honest one. Muted reads as zero; touching the slider unmutes, because
 * reaching for loudness is an unmute.
 */
export function AudioPlayerVolumeSlider({
  step = 0.05,
  label = 'Volume',
  className,
  ...props
}: AudioPlayerVolumeSliderProps) {
  const { audio, volume, muted, setVolume, toggle } = useAudioPlayer('AudioPlayerVolumeSlider');
  const effective = muted ? 0 : volume;

  return (
    <div
      data-slot='audio-player-volume-slider'
      className={cn('w-20', className)}
      {...props}
      dir='ltr'
    >
      <ScrubBar
        duration={1}
        value={effective}
        // Volume is a fraction, not a media time — the bar re-phrases at its
        // own level through the formatValueText contract, so drags, key
        // presses and React commits all speak percent, in every write path.
        formatValueText={(fraction) => `${Math.round(clamp01(fraction) * 100)}%`}
        onScrub={(next) => {
          // Live gain per move without a React render: the element is the
          // truth during the gesture; the mirror syncs on release.
          const element = audio;
          if (!element) return;
          element.volume = clamp01(next);
          if (element.volume > 0) element.muted = false;
        }}
        onScrubEnd={(final) => {
          setVolume(final);
        }}
      >
        <ScrubBarTrack
          step={step}
          label={label}
          onKeyDownCapture={(event) => {
            // Space is inert on a slider; on media surfaces it toggles
            // playback instead of scrolling the page.
            if (event.key !== ' ') return;
            event.preventDefault();
            toggle();
          }}
        >
          <ScrubBarRail />
          <ScrubBarProgress />
          <ScrubBarThumb className='size-2.5 border' />
        </ScrubBarTrack>
      </ScrubBar>
    </div>
  );
}

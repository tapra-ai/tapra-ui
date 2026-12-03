'use client';

import { useEffect, useState } from 'react';
import { Download, Volume, Volume1, Volume2, VolumeX } from 'lucide-react';

import {
  AudioPlayer,
  AudioPlayerButton,
  AudioPlayerDuration,
  AudioPlayerMuteButton,
  AudioPlayerProgress,
  AudioPlayerSpeed,
  AudioPlayerTime,
  AudioPlayerVolume,
  AudioPlayerVolumeSlider,
  AudioPlayerWaveformProgress,
  useAudioPlayer
} from '@/components/ui/audio-player';
import { seededRandom } from '@/lib/voice-core';
import { cn } from '@/lib/utils';

export const demoMeta = [
  { id: 'transport', title: 'The full transport', component: 'AudioPlayerTransport' },
  { id: 'compact', title: 'Compact pill', component: 'AudioPlayerCompact' },
  { id: 'minimal', title: 'Minimal pair', component: 'AudioPlayerMinimal' },
  { id: 'duel', title: 'Exclusive playback', component: 'AudioPlayerDuel' },
  { id: 'error', title: 'Error and retry', component: 'AudioPlayerErrorState' }
];

/**
 * Synthesize a small WAV in memory: melodic enough to hear, small enough to
 * build on every mount without cost. Demos must work offline — no CDN audio,
 * no network dependency. The seed shifts the motif so two instances of the
 * same generator are audibly different.
 */
function synthesizeDemoWav(
  seconds = 14,
  seed = 42
): { url: string; peaks: number[]; revoke: () => void } {
  const rate = 22050;
  const count = Math.floor(seconds * rate);
  const data = new Int16Array(count);
  const random = seededRandom(seed);
  // A simple three-note motif with decay, deterministic per seed.
  const base = 330 + random() * 220;
  const notes = [base, base * 1.19, base * 1.5, base * 1.19];
  const noteLength = Math.floor(count / notes.length);
  const noise = Array.from({ length: 64 }, () => random() * 2 - 1);
  for (let i = 0; i < count; i += 1) {
    const noteIndex = Math.min(notes.length - 1, Math.floor(i / noteLength));
    const freq = notes[noteIndex];
    const t = (i % noteLength) / rate;
    const envelope = Math.exp(-t * 2.2) * Math.min(1, t * 30);
    const vibrato = 1 + 0.004 * Math.sin(2 * Math.PI * 5 * t);
    const sample =
      Math.sin(2 * Math.PI * freq * vibrato * t) * 0.7 +
      Math.sin(2 * Math.PI * freq * 2 * t) * 0.2 +
      (noise[i % noise.length] ?? 0) * 0.02;
    data[i] = Math.max(-1, Math.min(1, sample * envelope)) * 32767;
  }

  // PCM WAV header.
  const bytesPerSample = 2;
  const buffer = new ArrayBuffer(44 + count * bytesPerSample);
  const view = new DataView(buffer);
  const writeString = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + count * bytesPerSample, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * bytesPerSample, true);
  view.setUint16(32, bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, count * bytesPerSample, true);
  for (let i = 0; i < count; i += 1) view.setInt16(44 + i * 2, data[i], true);

  const blob = new Blob([buffer], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);

  // Peaks for the waveform: one pass over the samples.
  const peakCount = 160;
  const peaks: number[] = [];
  const windowSize = Math.floor(count / peakCount);
  for (let peak = 0; peak < peakCount; peak += 1) {
    let max = 0;
    const start = peak * windowSize;
    for (let i = start; i < Math.min(count, start + windowSize); i += 7) {
      max = Math.max(max, Math.abs(data[i] / 32767));
    }
    peaks.push(Math.min(1, max * 1.4));
  }

  return { url, peaks, revoke: () => URL.revokeObjectURL(url) };
}

function useDemoAudio(seed = 42) {
  const [audio, setAudio] = useState<ReturnType<typeof synthesizeDemoWav> | null>(null);
  useEffect(() => {
    const synth = synthesizeDemoWav(14, seed);
    setAudio(synth);
    return () => synth.revoke();
  }, [seed]);
  return audio;
}

/**
 * The pre-audio placeholder mirrors the mounted composition's geometry —
 * same shapes, same positions, same rhythm — so the swap is a fade-in of
 * content, never a layout jump. Rectangles that pulse are a screenshot of
 * loading; these are the player's bones.
 */
function TransportSkeleton() {
  return (
    <div
      data-slot='demo-transport-skeleton'
      aria-hidden='true'
      className='border-border bg-card w-full max-w-xl rounded-xl border p-4'
    >
      <div className='flex items-center gap-3'>
        <div className='bg-muted size-9 shrink-0 rounded-full' />
        <div className='flex h-[52px] flex-1 items-center gap-[3px]'>
          {Array.from({ length: 48 }, (_, i) => (
            <div
              key={i}
              className='bg-muted w-[3px] flex-none rounded-full'
              style={{ height: `${14 + Math.round(30 * Math.abs(Math.sin(i * 1.7)))}%` }}
            />
          ))}
        </div>
      </div>
      <div className='mt-3 flex items-center gap-1.5'>
        <div className='bg-muted h-3 w-8 rounded-sm' />
        <div className='bg-muted h-3 w-2 rounded-sm' />
        <div className='bg-muted h-3 w-8 rounded-sm' />
        <div className='ms-auto flex items-center gap-2'>
          <div className='bg-muted h-6 w-11 rounded-md' />
          <div className='bg-muted size-7 rounded-md' />
          <div className='bg-muted h-1 w-20 rounded-full' />
        </div>
      </div>
    </div>
  );
}

/**
 * Volume icon tier: the glyph tells the truth about loudness, not just
 * mute — silent, low, medium, full. The transitions between tiers are
 * instant because loudness itself is instant.
 */
function volumeIcon(muted: boolean, volume: number) {
  if (muted) return <VolumeX className='size-4' />;
  if (volume < 0.34) return <Volume className='size-4' />;
  if (volume < 0.67) return <Volume1 className='size-4' />;
  return <Volume2 className='size-4' />;
}

const ICON_BUTTON_DEMO =
  // The download affordance shares the transport's press sentence: fast in,
  // slow settle out, scale 0.96 on the canonical ease (the CSS is colocated
  // in audio-player; these classes pick up the visual half).
  'relative inline-flex size-8 items-center justify-center rounded-md hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none before:absolute before:-inset-1 before:rounded-lg before:content-[""] transition-[background-color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] active:duration-[110ms] motion-reduce:transition-none motion-reduce:active:scale-100';

/** The canonical composition: waveform scrubber, transport, speed, volume, download. */
export function AudioPlayerTransport() {
  const audio = useDemoAudio();
  if (!audio) return <TransportSkeleton />;
  return (
    <div className='w-full max-w-xl space-y-2'>
      <AudioPlayer src={audio.url} className='border-border bg-card rounded-xl border p-4'>
        <div className='flex items-center gap-3'>
          {/* The default morph face is the canonical look — the play/pause
              glyphs hand off through the mid-scale crossfade the component
              ships, not a custom render prop. */}
          <AudioPlayerButton className='bg-primary text-primary-foreground hover:bg-primary/90' />
          {/* min-w-0: the waveform owns every leftover pixel and none of the
              fixed chrome's — a canvas's min-content would otherwise crowd
              the row's controls off their own width on narrow surfaces. */}
          <div className='flex h-full min-w-0 flex-1 items-center self-stretch'>
            <AudioPlayerWaveformProgress peaks={audio.peaks} height={52} />
          </div>
        </div>
        <div className='mt-3 flex flex-wrap items-center gap-x-3 gap-y-2'>
          {/* The wrap sentence: instruments with instruments, controls with
              controls. Where the row fits it is one line — readouts at the
              start, download closing it at the end. Where it does not, the
              control strip wraps whole to its own line, end-aligned, with
              the rail compressing to its floor instead of being crushed. */}
          <div className='flex items-center gap-1.5'>
            <AudioPlayerTime />
            <span className='text-muted-foreground/60 text-xs'>/</span>
            <AudioPlayerDuration />
            <AudioPlayerTime showRemaining className='text-muted-foreground/60 ms-1.5' />
          </div>
          <div className='ms-auto flex items-center gap-2'>
            <AudioPlayerSpeed />
            <AudioPlayerVolume className='min-w-0'>
              <AudioPlayerMuteButton>
                {({ muted, volume }) => volumeIcon(muted, volume)}
              </AudioPlayerMuteButton>
              {/* The rail compresses under pressure rather than forcing the
                  strip onto its own line — 80px preferred, 48px floor, the
                  meter never crushed to a tick. */}
              <AudioPlayerVolumeSlider className='w-20 min-w-12' />
            </AudioPlayerVolume>
            <a
              href={audio.url}
              download='tapra-demo.wav'
              aria-label='Download'
              className={cn(ICON_BUTTON_DEMO, 'shrink-0')}
            >
              <Download className='size-4' />
            </a>
          </div>
        </div>
      </AudioPlayer>
      <p dir='auto' className='text-muted-foreground px-1 text-xs leading-5'>
        Play it. Scrub the waveform, change the speed, drag the volume. Arrow keys move ±1s (shift
        ±5s), Home/End jump the edges, space toggles playback — screen readers hear the position as
        time, live.
      </p>
    </div>
  );
}

/** Compact composition: button, bar, time — the pill messaging surfaces use. */
export function AudioPlayerCompact() {
  const audio = useDemoAudio(7);
  if (!audio) {
    return (
      <div
        aria-hidden='true'
        className='border-border bg-card flex w-full max-w-md items-center gap-2 rounded-full border py-1.5 ps-1 pe-2.5'
      >
        <div className='bg-muted size-8 shrink-0 rounded-full' />
        <div className='bg-muted h-1 flex-1 rounded-full' />
        <div className='bg-muted h-3 w-8 rounded-sm' />
      </div>
    );
  }
  return (
    <div className='w-full max-w-md space-y-2'>
      <AudioPlayer src={audio.url}>
        <div
          data-slot='demo-player-pill'
          className='border-border bg-card flex items-center gap-2 rounded-full border py-1.5 ps-1 pe-2.5'
        >
          <AudioPlayerButton className='bg-primary text-primary-foreground hover:bg-primary/90 size-8' />
          <AudioPlayerProgress />
          <AudioPlayerTime />
        </div>
      </AudioPlayer>
      <p dir='auto' className='text-muted-foreground px-1 text-xs leading-5'>
        Three parts, no chrome: the rail blooms under the hand, the readout counts in mono.
      </p>
    </div>
  );
}

/** The smallest honest player: one button, two readouts, nothing else. */
export function AudioPlayerMinimal() {
  const audio = useDemoAudio(23);
  if (!audio) {
    return (
      <div
        aria-hidden='true'
        className='flex w-full max-w-md items-center gap-2.5 px-1 py-1'
      >
        <div className='bg-muted size-9 shrink-0 rounded-full' />
        <div className='bg-muted h-3 w-8 rounded-sm' />
        <div className='bg-muted h-3 w-2 rounded-sm' />
        <div className='bg-muted h-3 w-8 rounded-sm' />
      </div>
    );
  }
  return (
    <div className='w-full max-w-md space-y-2'>
      <AudioPlayer src={audio.url}>
        <div className='flex items-center gap-2.5 px-1 py-1'>
          <AudioPlayerButton className='bg-primary text-primary-foreground hover:bg-primary/90' />
          <AudioPlayerTime />
          <span className='text-muted-foreground/60 text-xs'>/</span>
          <AudioPlayerDuration />
        </div>
      </AudioPlayer>
      <p dir='auto' className='text-muted-foreground px-1 text-xs leading-5'>
        No scrubber at all: for clips so short seeking is noise, the transport is the button.
      </p>
    </div>
  );
}

/**
 * Two independent players side by side. Both join the audio-focus group by
 * default, so starting one pauses the other — the behavior phones already
 * taught users. `exclusive={false}` would let them overlap instead.
 */
export function AudioPlayerDuel() {
  const first = useDemoAudio(13);
  const second = useDemoAudio(97);
  if (!first || !second) {
    return (
      <div aria-hidden='true' className='grid w-full max-w-xl gap-3 sm:grid-cols-2'>
        {[0, 1].map((n) => (
          <div key={n} className='border-border bg-card rounded-xl border p-3'>
            <div className='mb-2 flex items-center gap-2'>
              <div className='bg-muted size-8 rounded-full' />
              <div className='bg-muted h-3.5 w-14 rounded-sm' />
              <div className='flex-1' />
              <div className='bg-muted h-6 w-11 rounded-md' />
            </div>
            <div className='bg-muted h-1 w-full rounded-full' />
            <div className='mt-1.5 flex items-center gap-1.5 px-0.5'>
              <div className='bg-muted h-3 w-8 rounded-sm' />
              <div className='bg-muted h-3 w-8 rounded-sm' />
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className='w-full max-w-xl space-y-2'>
      <div className='grid gap-3 sm:grid-cols-2'>
        {[
          { audio: first, name: 'Voice A' },
          { audio: second, name: 'Voice B' }
        ].map(({ audio, name }) => (
          <AudioPlayer
            key={name}
            src={audio.url}
            label={`Audio player, ${name}`}
            className='border-border bg-card rounded-xl border p-3'
          >
            <div className='mb-2 flex items-center gap-2'>
              <AudioPlayerButton className='bg-primary text-primary-foreground hover:bg-primary/90 size-8' />
              <span className='text-sm font-medium'>{name}</span>
              <div className='flex-1' />
              <AudioPlayerSpeed />
            </div>
            <AudioPlayerProgress />
            <div className='mt-1.5 flex items-center gap-1.5 px-0.5'>
              <AudioPlayerTime />
              <span className='text-muted-foreground/60 text-xs'>/</span>
              <AudioPlayerDuration />
            </div>
          </AudioPlayer>
        ))}
      </div>
      <p dir='auto' className='text-muted-foreground px-1 text-xs leading-5'>
        Press play on either card — the other pauses. One sound at a time, like the phone in your
        pocket.
      </p>
    </div>
  );
}

/**
 * Broken sources surface the error state; pressing play retries the load,
 * and swapping in a working clip recovers without remounting.
 */
export function AudioPlayerErrorState() {
  const good = useDemoAudio(21);
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const [fixed, setFixed] = useState(false);
  useEffect(() => {
    // Bytes that look like audio but decode to nothing: deterministic offline
    // failure, no network needed.
    const blob = new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    setBrokenUrl(url);
    return () => URL.revokeObjectURL(url);
  }, []);
  if (!brokenUrl || !good) {
    return (
      <div
        aria-hidden='true'
        className='border-border bg-card w-full max-w-md rounded-xl border p-3'
      >
        <div className='flex items-center gap-2'>
          <div className='bg-muted size-8 rounded-full' />
          <div className='bg-muted h-1 flex-1 rounded-full' />
          <div className='bg-muted h-3 w-8 rounded-sm' />
        </div>
      </div>
    );
  }
  return (
    <div className='w-full max-w-md space-y-2'>
      <AudioPlayer
        src={fixed ? good.url : brokenUrl}
        className='border-border bg-card rounded-xl border p-3'
      >
        <AudioPlayerErrorBody />
      </AudioPlayer>
      <div className='flex items-center gap-2 px-1'>
        <button
          type='button'
          onClick={() => setFixed((value) => !value)}
          className='border-border hover:bg-muted rounded-md border px-2 py-1 text-xs transition-colors active:scale-[0.97]'
        >
          {fixed ? 'Break the source again' : 'Swap in a working clip'}
        </button>
        <span className='text-muted-foreground text-xs'>
          {fixed ? 'Healthy source — the player recovered in place.' : 'Broken source, on purpose.'}
        </span>
      </div>
    </div>
  );
}

function AudioPlayerErrorBody() {
  const { error, playing } = useAudioPlayer('AudioPlayerErrorBody');
  return (
    <div className='space-y-2'>
      <div className='flex items-center gap-2'>
        {/* The error halo: the button itself carries the failure state —
            a tight destructive ring hugging the transport, so the retry
            invitation is visible before the explanation below is read.
            Press it — the retry reloads the resource, and a working clip
            clears the ring in place. No offset: a floating frame reads as
            decoration, a hugging ring reads as state. */}
        <AudioPlayerButton
          className={cn(
            'bg-primary text-primary-foreground hover:bg-primary/90 size-8',
            error && 'ring-destructive/70 ring-2'
          )}
        />
        <AudioPlayerProgress />
        <AudioPlayerTime />
      </div>
      {error ? (
        <p dir='auto' className='text-destructive px-1 text-xs leading-5' role='alert'>
          This clip could not be loaded. Press play to retry, or swap in a working clip below.
        </p>
      ) : (
        <p dir='auto' className='text-muted-foreground px-1 text-xs leading-5'>
          {playing ? 'Playing — the error state cleared itself.' : 'Press play.'}
        </p>
      )}
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { Download, Pause, Play, Volume2, VolumeX } from 'lucide-react';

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

export const demoMeta = [
  { id: 'transport', title: 'Full waveform transport', component: 'AudioPlayerTransport' },
  { id: 'compact', title: 'Compact composition', component: 'AudioPlayerCompact' },
  { id: 'duel', title: 'Exclusive playback duel', component: 'AudioPlayerDuel' },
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

/** The full composition: waveform scrubber, transport, speed, volume, download. */
export function AudioPlayerTransport() {
  const audio = useDemoAudio();
  if (!audio) return <div className='bg-muted h-24 w-full max-w-xl animate-pulse rounded-lg' />;
  return (
    <div className='w-full max-w-xl space-y-2'>
      <AudioPlayer src={audio.url} className='border-border bg-card rounded-xl border p-4'>
        <div className='flex items-center gap-3'>
          <AudioPlayerButton className='bg-primary text-primary-foreground hover:bg-primary/90'>
            {({ playing }) =>
              playing ? (
                <Pause className='size-4' fill='currentColor' />
              ) : (
                <Play className='size-4' fill='currentColor' />
              )
            }
          </AudioPlayerButton>
          <div className='flex-1'>
            <AudioPlayerWaveformProgress peaks={audio.peaks} height={56} />
          </div>
        </div>
        <div className='mt-3 flex flex-wrap items-center gap-x-3 gap-y-2'>
          {/* Two semantic groups, so a narrow row breaks cleanly instead of
              crushing the volume rail: readouts stay with readouts, transport
              controls stay with transport controls. One line where it fits,
              two honest lines where it does not. */}
          <div className='flex items-center gap-1.5'>
            <AudioPlayerTime />
            <span className='text-muted-foreground text-xs'>/</span>
            <AudioPlayerDuration />
            <AudioPlayerTime showRemaining className='text-muted-foreground/70 ms-1' />
          </div>
          <div className='ms-auto flex items-center gap-2'>
            <AudioPlayerSpeed />
            <AudioPlayerVolume>
              <AudioPlayerMuteButton>
                {({ muted }) =>
                  muted ? <VolumeX className='size-4' /> : <Volume2 className='size-4' />
                }
              </AudioPlayerMuteButton>
              <AudioPlayerVolumeSlider />
            </AudioPlayerVolume>
            <a
              href={audio.url}
              download='tapra-demo.wav'
              aria-label='Download'
              className='hover:bg-muted focus-visible:ring-ring/50 relative inline-flex size-8 items-center justify-center rounded-md transition-colors before:absolute before:-inset-1 before:rounded-lg before:content-[""] focus-visible:ring-3 focus-visible:outline-none'
            >
              <Download className='size-4' />
            </a>
          </div>
        </div>
      </AudioPlayer>
      <p className='text-muted-foreground px-1 text-xs'>
        Focus the waveform and scrub with arrow keys (shift for bigger steps), Home/End for the
        edges, space to play and pause. Screen readers hear the position in time — "0:42 of 2:15" —
        tracking playback live, never a raw slider number.
      </p>
    </div>
  );
}

/** Minimal composition: button, bar, time. */
export function AudioPlayerCompact() {
  const audio = useDemoAudio(7);
  if (!audio) return <div className='bg-muted h-12 w-full max-w-md animate-pulse rounded-lg' />;
  return (
    <div className='w-full max-w-md'>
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
    return <div className='bg-muted h-32 w-full max-w-xl animate-pulse rounded-lg' />;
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
              <span className='text-muted-foreground text-xs'>/</span>
              <AudioPlayerDuration />
            </div>
          </AudioPlayer>
        ))}
      </div>
      <p className='text-muted-foreground px-1 text-xs'>
        Press play on either card: the other pauses. One sound at a time, like the phone in your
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
    return <div className='bg-muted h-16 w-full max-w-md animate-pulse rounded-lg' />;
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
          className='border-border hover:bg-muted rounded-md border px-2 py-1 text-xs transition-colors'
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
        <AudioPlayerButton className='bg-primary text-primary-foreground hover:bg-primary/90 size-8' />
        <AudioPlayerProgress />
        <AudioPlayerTime />
      </div>
      {error ? (
        <p className='text-destructive px-1 text-xs' role='alert'>
          This clip could not be loaded. Press play to retry, or swap in a working clip below.
        </p>
      ) : (
        <p className='text-muted-foreground px-1 text-xs'>
          {playing ? 'Playing — the error state cleared itself.' : 'Press play.'}
        </p>
      )}
    </div>
  );
}

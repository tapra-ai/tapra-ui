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
  AudioPlayerWaveformProgress
} from '@/components/ui/audio-player';
import { seededRandom } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'transport', title: 'Full waveform transport', component: 'AudioPlayerTransport' },
  { id: 'compact', title: 'Compact composition', component: 'AudioPlayerCompact' }
];

/**
 * Synthesize a small WAV in memory: melodic enough to hear, small enough to
 * build on every mount without cost. Demos must work offline — no CDN audio,
 * no network dependency.
 */
function synthesizeDemoWav(seconds = 14): { url: string; peaks: number[]; revoke: () => void } {
  const rate = 22050;
  const count = Math.floor(seconds * rate);
  const data = new Int16Array(count);
  // A simple three-note motif with decay, deterministic.
  const notes = [440, 523.25, 659.25, 523.25];
  const noteLength = Math.floor(count / notes.length);
  const random = seededRandom(42);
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

function useDemoAudio() {
  const [audio, setAudio] = useState<ReturnType<typeof synthesizeDemoWav> | null>(null);
  useEffect(() => {
    const synth = synthesizeDemoWav();
    setAudio(synth);
    return () => synth.revoke();
  }, []);
  return audio;
}

/** The full composition: waveform scrubber, transport, speed, volume. */
export function AudioPlayerTransport() {
  const audio = useDemoAudio();
  if (!audio) return <div className='bg-muted h-24 w-full max-w-xl animate-pulse rounded-lg' />;
  return (
    <div className='w-full max-w-xl'>
      <AudioPlayer src={audio.url} className='border-border bg-card rounded-xl border p-4'>
        <div className='flex items-center gap-3'>
          <AudioPlayerButton className='bg-primary text-primary-foreground hover:bg-primary/90'>
            {({ playing }) =>
              playing ? <Pause className='size-4' /> : <Play className='size-4' />
            }
          </AudioPlayerButton>
          <div className='flex-1'>
            <AudioPlayerWaveformProgress peaks={audio.peaks} height={56} />
          </div>
        </div>
        <div className='mt-3 flex items-center gap-3'>
          <AudioPlayerTime />
          <span className='text-muted-foreground text-xs'>/</span>
          <AudioPlayerDuration />
          <div className='flex-1' />
          <AudioPlayerSpeed />
          <AudioPlayerVolume>
            <AudioPlayerMuteButton>
              {({ muted }) =>
                muted ? <VolumeX className='size-4' /> : <Volume2 className='size-4' />
              }
            </AudioPlayerMuteButton>
          </AudioPlayerVolume>
          <a
            href={audio.url}
            download='tapra-demo.wav'
            aria-label='Download'
            className='hover:bg-muted inline-flex size-8 items-center justify-center rounded-md transition-colors'
          >
            <Download className='size-4' />
          </a>
        </div>
      </AudioPlayer>
    </div>
  );
}

/** Minimal composition: button, bar, time. */
export function AudioPlayerCompact() {
  const audio = useDemoAudio();
  if (!audio) return <div className='bg-muted h-12 w-full max-w-md animate-pulse rounded-lg' />;
  return (
    <div className='w-full max-w-md'>
      <AudioPlayer src={audio.url}>
        <div className='border-border bg-card flex items-center gap-2 rounded-full border py-1.5 ps-1.5 pe-3'>
          <AudioPlayerButton className='bg-primary text-primary-foreground hover:bg-primary/90 size-8'>
            {({ playing }) =>
              playing ? <Pause className='size-3.5' /> : <Play className='size-3.5' />
            }
          </AudioPlayerButton>
          <AudioPlayerProgress />
          <AudioPlayerTime />
        </div>
      </AudioPlayer>
    </div>
  );
}

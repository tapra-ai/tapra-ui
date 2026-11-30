'use client';

import { useEffect, useMemo, useState } from 'react';

import { VoicePicker, type VoicePickerVoice } from '@/components/ui/voice-picker';

export const demoMeta = [
  { id: 'grid', title: 'Grid gallery with tone previews', component: 'VoicePickerGrid' },
  { id: 'list', title: 'List layout', component: 'VoicePickerList' }
];

/**
 * Zero backend means zero audio files — but a picker demo that can't audition
 * proves nothing. So the previews are synthesized in the browser: short PCM
 * tones encoded as WAV blobs, one pitch per voice. The real catalog ships
 * URLs; the component can't tell the difference, which is exactly the point.
 */
function encodeToneWav(frequency: number, seconds = 1.1): Blob {
  const sampleRate = 8000;
  const count = Math.floor(sampleRate * seconds);
  const pcm = new Int16Array(count);
  for (let index = 0; index < count; index += 1) {
    const time = index / sampleRate;
    // Attack/decay envelope + a soft octave mix: reads as a voice-ish timbre
    // rather than a test beep.
    const envelope = Math.min(1, time * 12) * Math.max(0, 1 - Math.pow(time / seconds, 3));
    const sample =
      Math.sin(2 * Math.PI * frequency * time) * 0.7 +
      Math.sin(2 * Math.PI * frequency * 2 * time) * 0.2;
    pcm[index] = Math.round(sample * envelope * 32767 * 0.6);
  }
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  for (let index = 0; index < pcm.length; index += 1) {
    view.setInt16(44 + index * 2, pcm[index] ?? 0, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Object URLs for the tone previews, revoked on unmount. Frequencies keyed by
 * voice id: stable across renders, so playback never restarts over a re-render.
 */
function useTonePreviews(frequencies: Record<string, number>): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = JSON.stringify(frequencies);
  useEffect(() => {
    const parsed = JSON.parse(key) as Record<string, number>;
    const created: Record<string, string> = {};
    for (const [id, frequency] of Object.entries(parsed)) {
      created[id] = URL.createObjectURL(encodeToneWav(frequency));
    }
    setUrls(created);
    return () => {
      for (const url of Object.values(created)) URL.revokeObjectURL(url);
    };
  }, [key]);
  return urls;
}

/**
 * A realistic Tunisian catalog: Latin and Arabic names side by side, mixed
 * Derja/French/English descriptions — the direction handling is not cosmetic.
 * One voice deliberately ships without a previewUrl: no button, no crash.
 */
function useCatalog(): VoicePickerVoice[] {
  const previews = useTonePreviews({ youssef: 150, zeineb: 265, karim: 120, sarra: 290 });
  return useMemo(
    (): VoicePickerVoice[] => [
      {
        id: 'youssef',
        name: 'Youssef',
        description:
          'Warm, steady narrator — the default Derja male voice. صوت دافئ وثابت للحكايات الطويلة.',
        previewUrl: previews.youssef,
        labels: { gender: 'male', accent: 'Tunisian', tone: 'warm' }
      } satisfies VoicePickerVoice,
      {
        id: 'zeineb',
        name: 'زينب',
        description: 'Énergique et claire — parfaite pour les publicités والإعلانات القصيرة.',
        previewUrl: previews.zeineb,
        labels: { gender: 'female', accent: 'Tunisian', tone: 'bright' }
      },
      {
        id: 'karim',
        name: 'Karim',
        description: 'Deep, slow documentary voice. عميق وهادئ، ينجم يقرا وثائقيات كاملة.',
        previewUrl: previews.karim,
        labels: { gender: 'male', accent: 'Tunisian', tone: 'deep' }
      },
      {
        id: 'sarra',
        name: 'Sarra',
        description: 'Young conversational voice — assistants, agents, والحكايات اليومية.',
        previewUrl: previews.sarra,
        labels: { gender: 'female', age: 'young', tone: 'casual' }
      },
      {
        id: 'french-standard',
        name: 'Chloé',
        description: 'Voix française standard — pour les contenus entièrement en français.',
        labels: { gender: 'female', accent: 'French', tone: 'neutral' }
      },
      {
        id: 'عم_صالح',
        name: 'عم صالح',
        description: 'صوت جدّي حكيم — يحكي بالتونسي العتيق، مثالي للقصص التراثية.',
        previewUrl: previews.youssef,
        labels: { gender: 'male', age: 'senior', tone: 'wise' }
      }
    ],
    [previews]
  );
}

/**
 * Grid layout: audition voices (tones, in this offline demo), arrow around
 * spatially — Right/Left follow reading order in both directions, Up/Down are
 * geometric. Clicking a voice selects it; previewing never does.
 */
export function VoicePickerGrid() {
  const voices = useCatalog();
  const [voiceId, setVoiceId] = useState('zeineb');

  return (
    <div className='w-full max-w-2xl space-y-3'>
      <VoicePicker voices={voices} value={voiceId} onValueChange={setVoiceId} />
      <p className='text-muted-foreground text-xs leading-5'>
        Selected:{' '}
        <code dir='ltr' className='text-[11px]'>
          {voiceId}
        </code>{' '}
        — audition as much as you like: previews never change the selection. Chloé has no
        previewUrl, so she simply has no button. The previews here are synthesized tones; production
        catalogs pass real audio URLs.
      </p>
    </div>
  );
}

/** The same catalog in list layout — vertical arrows walk the single column. */
export function VoicePickerList() {
  const voices = useCatalog();
  const [voiceId, setVoiceId] = useState('youssef');

  return (
    <div className='w-full max-w-xl space-y-3'>
      <VoicePicker voices={voices} value={voiceId} onValueChange={setVoiceId} layout='list' />
    </div>
  );
}

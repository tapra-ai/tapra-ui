'use client';

import { useEffect, useMemo, useState } from 'react';

import { VoicePicker, type VoicePickerVoice } from '@/components/ui/voice-picker';

export const demoMeta = [
  { id: 'grid', title: 'Grid gallery with tone previews', component: 'VoicePickerGrid' },
  { id: 'list', title: 'List layout', component: 'VoicePickerList' },
  { id: 'states', title: 'Loading and empty states', component: 'VoicePickerStates' },
  { id: 'single', title: 'A single voice', component: 'VoicePickerSingle' }
];

/**
 * Zero backend means zero audio files — but a picker demo that can't audition
 * proves nothing. So the previews are synthesized in the browser: short PCM
 * phrases encoded as WAV blobs, one voice print per voice. The real catalog
 * ships URLs; the component can't tell the difference, which is exactly the
 * point.
 *
 * The synthesis is tuned to read as "a person talking", not a test beep:
 * syllable pulses (the amplitude swells and decays like speech rhythm), a
 * gentle vibrato, and harmonics that roll off like a voice rather than a
 * sine generator. Every voice is one pitch — identity you can hear.
 */
function encodeVoicePhrase(frequency: number, seconds = 1.6): Blob {
  const sampleRate = 16000;
  const count = Math.floor(sampleRate * seconds);
  const pcm = new Int16Array(count);
  let phase = 0;
  for (let index = 0; index < count; index += 1) {
    const time = index / sampleRate;
    // Vibrato: a slow 5.5 Hz wobble, a few cents deep — voices are never steady.
    const vibrato = 1 + Math.sin(2 * Math.PI * 5.5 * time) * 0.006;
    phase += (2 * Math.PI * frequency * vibrato) / sampleRate;
    // Syllable rhythm: swells around 2.8 Hz, shaped so consonant-ish moments
    // dip rather than gate on/off.
    const syllable =
      0.25 + 0.75 * Math.pow(Math.max(0, Math.sin(2 * Math.PI * 2.8 * time + 0.6)), 0.8);
    // Attack and release on the whole phrase: no clicks at the edges.
    const envelope = Math.min(1, time * 20) * Math.min(1, (seconds - time) * 8);
    // Harmonic stack with a steep rolloff — warm and vocal rather than piercing.
    const sample =
      Math.sin(phase) * 0.55 +
      Math.sin(phase * 2) * 0.22 +
      Math.sin(phase * 3) * 0.1 +
      Math.sin(phase * 4.02) * 0.04;
    pcm[index] = Math.round(sample * envelope * syllable * 32767 * 0.55);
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
      created[id] = URL.createObjectURL(encodeVoicePhrase(frequency));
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
 * One voice deliberately ships without a previewUrl: no button, no crash, the
 * initial disc keeps the grid's rhythm. One more has a long compound name so
 * truncation is visible in the demo itself.
 */
function useCatalog(): VoicePickerVoice[] {
  const previews = useTonePreviews({ youssef: 110, zeineb: 200, karim: 92, sarra: 218 });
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
        name: 'عم صالح بن رجب الفرجاني',
        description: 'صوت جدّي حكيم — يحكي بالتونسي العتيق، مثالي للقصص التراثية والحكايات.',
        previewUrl: previews.karim,
        labels: { gender: 'male', age: 'senior', accent: 'Tunisian', tone: 'wise' }
      }
    ],
    [previews]
  );
}

/**
 * Grid layout: audition voices (synthesized phrases, in this offline demo),
 * arrow around spatially — all four arrows are physical (Right always moves
 * visually right, in both writing directions; geometry decides, so no RTL
 * inversion is ever needed). Clicking a voice selects it; previewing never
 * does. Shift+Space auditions the focused voice from the keyboard.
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
        — hover a disc and the initial becomes a play glyph; press it and the disc fills and
        breathes an equalizer. Audition as much as you like: previews never change the selection.
        Chloé has no previewUrl, so her disc stays an initial. The previews here are synthesized
        phrases; production catalogs pass real audio URLs.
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

/**
 * The two surfaces a catalog fetch needs: skeleton cards while voices load
 * (anatomy-identical, so nothing jumps when data lands), and an honest empty
 * state instead of a silent blank when the catalog comes back empty.
 */
export function VoicePickerStates() {
  return (
    <div className='grid w-full max-w-3xl gap-6 sm:grid-cols-2'>
      <div className='space-y-2'>
        <p className='text-muted-foreground text-xs font-medium'>loading</p>
        <VoicePicker voices={[]} loading className='sm:grid-cols-1 lg:grid-cols-1' />
      </div>
      <div className='space-y-2'>
        <p className='text-muted-foreground text-xs font-medium'>empty</p>
        <VoicePicker voices={[]} className='sm:grid-cols-1 lg:grid-cols-1' />
      </div>
    </div>
  );
}

/**
 * The degenerate case that most pickers render awkwardly: one voice. The card
 * still carries the full anatomy — disc, selection, audition — and spatial
 * arrows simply find nothing and stay put.
 */
export function VoicePickerSingle() {
  const previews = useTonePreviews({ youssef: 110 });
  const [voiceId, setVoiceId] = useState<string>('youssef');
  const voices = useMemo(
    (): VoicePickerVoice[] => [
      {
        id: 'youssef',
        name: 'Youssef',
        description: 'Warm, steady narrator — the only voice this account has access to.',
        previewUrl: previews.youssef,
        labels: { gender: 'male', accent: 'Tunisian', tone: 'warm' }
      }
    ],
    [previews.youssef]
  );

  return (
    <div className='w-full max-w-sm space-y-3'>
      <VoicePicker voices={voices} value={voiceId} onValueChange={setVoiceId} layout='list' />
    </div>
  );
}

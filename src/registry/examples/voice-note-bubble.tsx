'use client';

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';

import { VoiceNoteBubble } from '@/components/ui/voice-note-bubble';
import { Message, MessageAvatar, MessageContent, MessageTimestamp } from '@/components/ui/message';
import { formatClock, seededRandom } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'thread', title: 'Inside a message thread', component: 'VoiceNoteThread' },
  { id: 'playback', title: 'Playback: the wipe, the countdown, the speed', component: 'VoiceNotePlayback' },
  { id: 'lanes', title: 'Both lanes, rounded', component: 'VoiceNoteLanes' },
  { id: 'durations', title: 'Durations: seconds to a minute', component: 'VoiceNoteDurations' },
  { id: 'honesty', title: 'Playback honesty: with and without peaks', component: 'VoiceNoteHonesty' },
  { id: 'rtl', title: 'An RTL thread, natively', component: 'VoiceNoteRtl' }
];

/* Instrument-grade micro label: the docs' caption voice — mono, uppercase,
   tracked. dir auto because a consumer's Arabic copy must shape correctly
   in the same slot. */
function MicroLabel({ children }: { children: ReactNode }) {
  return (
    <span
      dir='auto'
      className='text-muted-foreground font-mono text-[10px] font-medium tracking-[0.14em] uppercase select-none'
    >
      {children}
    </span>
  );
}

/* The rounded-proof scope, shared with the message demos: the docs app is a
   flat theme (data-radius='0' on <html>), which flattens every token-derived
   corner — correct for Tapra, but the voice note's neutral state IS rounded,
   and a demo that cannot show the anatomy teaches nothing. This wrapper
   re-declares the radius tokens exactly the way the theme studio's preview
   scope does. Consumers on a stock shadcn theme get this look with zero
   wrappers. */
function RoundedScope({ children }: { children: ReactNode }) {
  return (
    <div
      data-radius='0.5rem'
      style={
        {
          '--radius': '0.5rem',
          '--radius-xs': '2px',
          '--radius-xl': '12px',
          '--radius-2xl': '16px',
          '--radius-3xl': '20px',
          '--radius-4xl': '24px'
        } as CSSProperties
      }
      className='contents'
    >
      {children}
    </div>
  );
}

/**
 * A synthetic voice note: speech-like amplitude structure encoded as a real
 * PCM16 WAV, with peaks measured from the SAME samples — the demo waveform
 * is the recording's true loudness shape, exactly like a captured note.
 *
 * The amplitude model is word-level, not sample-level: speech is phrases of
 * syllable bursts separated by real silence. Each word gets a length, an
 * emphasis (some words are spoken harder), and a pause after it — continuous
 * energy would render a picket fence of equal bars, which is neither how
 * voice notes look nor what the waveform exists to show.
 */
function synthVoiceNote(
  seed: number,
  seconds: number
): {
  buffer: ArrayBuffer;
  peaks: number[];
  durationMs: number;
} {
  const rate = 8000;
  const count = Math.floor(rate * seconds);
  const random = seededRandom(seed);
  const samples = new Int16Array(count);

  // The phrase plan, word by word, before any sample exists: each word is
  // [start, end) in samples with a gain and a syllable rate. Gaps between
  // words are true silence — the low bars that make a waveform readable.
  const words: Array<{ from: number; to: number; gain: number; syllable: number }> = [];
  let cursor = Math.floor(rate * 0.12);
  while (cursor < count - rate * 0.15) {
    const wordLength = Math.floor(rate * (0.18 + random() * 0.42));
    const to = Math.min(count - Math.floor(rate * 0.1), cursor + wordLength);
    if (to - cursor < rate * 0.08) break;
    words.push({
      from: cursor,
      to,
      gain: 0.45 + random() * 0.5,
      syllable: 2.5 + random() * 2.5
    });
    cursor = to + Math.floor(rate * (0.1 + random() * 0.3));
    // An occasional longer breath — the comma of speech.
    if (random() < 0.22) cursor += Math.floor(rate * (0.2 + random() * 0.25));
  }

  let phase = 0;
  const baseFreq = 3 + random() * 2;
  for (let index = 0; index < count; index += 1) {
    let amplitude = 0;
    for (const word of words) {
      if (index < word.from || index >= word.to) continue;
      const t = (index - word.from) / rate;
      const span = (word.to - word.from) / rate;
      // Syllable bursts inside the word: a rectified sine at the syllable
      // rate, so the word itself has peaks and valleys — plus a per-word
      // attack/release envelope so no word pops in or out.
      const syllables = Math.pow(Math.abs(Math.sin(Math.PI * word.syllable * t)), 1.4);
      const attack = Math.min(1, t * 30);
      const release = Math.min(1, (span - t) * 22);
      amplitude = word.gain * syllables * Math.min(attack, release);
      break;
    }
    phase += baseFreq * (0.9 + random() * 0.2) * 0.045;
    const sample = Math.sin(phase * Math.PI * 2) * amplitude * (0.75 + random() * 0.25);
    samples[index] = Math.round(sample * 32767 * 0.85);
  }

  // Peaks measured from the samples that were actually written — one bucket
  // per 100ms of audio, the resolution voice-note-recorder commits at. The
  // trailing partial bucket counts too: dropping it flatlines the note's
  // final word, a shape lie at exactly the moment speech ends.
  const peaks: number[] = [];
  const bucket = rate / 10;
  for (let start = 0; start < count; start += bucket) {
    let max = 0;
    const end = Math.min(count, start + bucket);
    for (let i = start; i < end; i += 1) {
      max = Math.max(max, Math.abs(samples[i] / 32767));
    }
    peaks.push(Math.min(1, max * 1.15));
  }

  // PCM16 mono WAV, the most boring honest container there is.
  const buffer = new ArrayBuffer(44 + count * 2);
  const view = new DataView(buffer);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + count * 2, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, count * 2, true);
  new Int16Array(buffer, 44).set(samples);
  return {
    buffer,
    peaks,
    durationMs: seconds * 1000
  };
}

/**
 * Blob URLs are a client-only artifact: minted inside useEffect they never
 * exist in SSR HTML (a `blob:nodedata:` server URL would be both unloadable
 * and a hydration mismatch). Until the effect lands, src is undefined and
 * the bubble renders its unloaded state for one frame — honest, and the
 * waveform is canvas anyway so there is nothing to pop.
 */
function useVoiceNoteUrl(buffer: ArrayBuffer): string | undefined {
  const [url, setUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    const objectUrl = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [buffer]);
  return url;
}

function useSynthVoiceNote(seed: number, seconds: number) {
  const note = useMemo(() => synthVoiceNote(seed, seconds), [seed, seconds]);
  const url = useVoiceNoteUrl(note.buffer);
  return { ...note, url };
}

/**
 * The canonical thing, first: voice notes inside the message anatomy. Two
 * consecutive notes from the customer zip into a grouping run (watch the
 * corners), the reply carries one back, and the whole row — play button,
 * waveform, countdown — mirrors with the lane in RTL while media time never
 * does.
 *
 * Press play on any note: the bright portion of the waveform is the played
 * fraction, painted straight from the audio clock — zero React renders per
 * frame — and starting one note pauses the other, because a thread speaks
 * one voice at a time.
 */
export function VoiceNoteThread() {
  const inbound = useSynthVoiceNote(11, 2.4);
  const followUp = useSynthVoiceNote(23, 1.2);
  const reply = useSynthVoiceNote(7, 3.1);
  return (
    <div className='w-full max-w-md space-y-4'>
      <Message from='user'>
        <MessageAvatar name='Ahmed' />
        {inbound.url ? (
          <VoiceNoteBubble
            src={inbound.url}
            peaks={inbound.peaks}
            durationMs={inbound.durationMs}
          />
        ) : null}
      </Message>
      <Message from='user'>
        <MessageAvatar name='Ahmed' />
        {followUp.url ? (
          <VoiceNoteBubble
            src={followUp.url}
            peaks={followUp.peaks}
            durationMs={followUp.durationMs}
          />
        ) : null}
        <MessageTimestamp status='read'>14:02</MessageTimestamp>
      </Message>
      <Message from='assistant'>
        <MessageAvatar name='Shop' />
        {reply.url ? (
          <VoiceNoteBubble src={reply.url} peaks={reply.peaks} durationMs={reply.durationMs} />
        ) : null}
      </Message>
      <Message from='assistant'>
        <MessageAvatar name='Shop' />
        <MessageContent>تمام، الطلبية تتجهز غدوة صباح ✓</MessageContent>
        <MessageTimestamp status='delivered'>
          {formatClock(14 * 3600 + 3 * 60).slice(0, 5)}
        </MessageTimestamp>
      </Message>
      <p className='text-muted-foreground text-xs leading-5'>
        Press play, then press it on the other note — the first pauses. Click the waveform to seek;
        focus it and the arrow keys walk it too, announcing each position in seconds.
      </p>
    </div>
  );
}

/**
 * The playback sentence, isolated on one note. Everything the hand can
 * reach answers: the play glyph morphs into pause through a mid-scale
 * crossfade, the wipe's leading edge is a hairline of accent ink riding the
 * exact playback position, the countdown speaks time REMAINING — descending,
 * the unit messaging surfaces use — and the speed pill cycles 1x → 1.5x →
 * 2x, reset to natural when the note ends.
 *
 * The rate control is present at rest, dimmed: a control that appears only
 * during playback is one nobody discovers, and a layout that reshuffles
 * when it arrives is worse than a quiet pill.
 */
export function VoiceNotePlayback() {
  const note = useSynthVoiceNote(41, 4.2);
  return (
    <div className='w-full max-w-md space-y-3'>
      {note.url ? (
        <VoiceNoteBubble src={note.url} peaks={note.peaks} durationMs={note.durationMs} />
      ) : null}
      <p className='text-muted-foreground text-xs leading-5'>
        Seek mid-note and pause: the countdown freezes at the position the wipe shows. Tap 1x and
        the rate cycles 1.5x → 2x → back — selection is instant, a rate is a fact. Let the note end
        and everything returns to rest: position rewound, total restored, rate back to 1x.
      </p>
    </div>
  );
}

/**
 * The two lanes in their rounded anatomy — what a stock shadcn install
 * renders with zero wrappers. The accent inversion is the contract to read:
 * the play button is always lane-foreground ink on lane-surface fill, so it
 * is contrast-true in every theme — never primary-on-primary, the invisible
 * play button a naive accent would paint on exactly the lane voice notes
 * favor.
 */
export function VoiceNoteLanes() {
  const user = useSynthVoiceNote(53, 2.1);
  const agent = useSynthVoiceNote(59, 2.1);
  return (
    <RoundedScope>
      <div className='flex w-full max-w-md flex-col gap-4'>
        <div className='flex flex-col gap-2'>
          <MicroLabel>user lane — the ink inverts with the surface</MicroLabel>
          <Message from='user'>
            {user.url ? (
              <VoiceNoteBubble src={user.url} peaks={user.peaks} durationMs={user.durationMs} />
            ) : null}
          </Message>
        </div>
        <div className='flex flex-col gap-2'>
          <MicroLabel>assistant lane — same contract, other direction</MicroLabel>
          <Message from='assistant'>
            {agent.url ? (
              <VoiceNoteBubble src={agent.url} peaks={agent.peaks} durationMs={agent.durationMs} />
            ) : null}
          </Message>
        </div>
        <p className='text-muted-foreground text-xs leading-5'>
          Both notes are 2.1 seconds — compare the corner anatomy against the flat docs
          theme: here the tail and the cascade read as the message family intends.
        </p>
      </div>
    </RoundedScope>
  );
}

/**
 * The width is fixed — a voice note is a compact instrument, not a layout —
 * but durations are not. The countdown typography is mono tabular at every
 * magnitude: seconds read as single digits, a minute reads with its leading
 * zero never jumping sideways, and the waveform density tells the length
 * before the digits do (one peak bucket per 100ms — longer notes weave a
 * tighter fabric into the same width).
 */
export function VoiceNoteDurations() {
  const blip = useSynthVoiceNote(67, 3);
  const sentence = useSynthVoiceNote(71, 24);
  const paragraph = useSynthVoiceNote(73, 72);
  return (
    <div className='w-full max-w-md space-y-4'>
      {[
        { note: blip, label: 'the yes-or-no note — seconds' },
        { note: sentence, label: 'the explanation — half a minute' },
        { note: paragraph, label: 'the story — over a minute' }
      ].map(({ note, label }) => (
        <div key={label} className='flex flex-col gap-1.5'>
          <MicroLabel>{label}</MicroLabel>
          {note.url ? (
            <VoiceNoteBubble src={note.url} peaks={note.peaks} durationMs={note.durationMs} />
          ) : null}
        </div>
      ))}
    </div>
  );
}

/**
 * The honesty contract: peaks are data the capture produced, never invented
 * decoration. The first note carries measured peaks; the second is the same
 * audio with peaks unknown — it stays playable but renders a flat baseline
 * and refuses a seek surface, because guessing loudness would be a lie.
 */
export function VoiceNoteHonesty() {
  const note = useSynthVoiceNote(31, 2.8);
  return (
    <div className='w-full max-w-md space-y-3'>
      <div className='flex flex-col gap-1.5'>
        <MicroLabel>peaks committed at capture time</MicroLabel>
        {note.url ? (
          <VoiceNoteBubble src={note.url} peaks={note.peaks} durationMs={note.durationMs} />
        ) : null}
      </div>
      <div className='flex flex-col gap-1.5'>
        <MicroLabel>same audio, peaks unknown — flat baseline, no fake seek</MicroLabel>
        {note.url ? <VoiceNoteBubble src={note.url} durationMs={note.durationMs} /> : null}
      </div>
    </div>
  );
}

/**
 * RTL is not a mirror of the English demo — it is the composition the
 * library is built for, in its own thread direction. The lanes flip, the
 * tails mirror, the play button rides the inline-start edge (the right) —
 * and media time never does: the wipe still travels left-to-right, the
 * countdown digits still run Latin, because the note's time is physical,
 * not textual.
 */
export function VoiceNoteRtl() {
  const question = useSynthVoiceNote(83, 2.6);
  const answer = useSynthVoiceNote(89, 3.4);
  return (
    <div dir='rtl' className='w-full max-w-md space-y-4'>
      <Message from='user'>
        <MessageAvatar name='أحمد' />
        {question.url ? (
          <VoiceNoteBubble
            src={question.url}
            peaks={question.peaks}
            durationMs={question.durationMs}
          />
        ) : null}
        <MessageTimestamp status='read'>14:02</MessageTimestamp>
      </Message>
      <Message from='assistant'>
        <MessageAvatar name='المحل' />
        {answer.url ? (
          <VoiceNoteBubble src={answer.url} peaks={answer.peaks} durationMs={answer.durationMs} />
        ) : null}
      </Message>
      <Message from='assistant'>
        <MessageAvatar name='المحل' />
        <MessageContent>تمام، الطلبية تتجهز غدوة صباح ✓</MessageContent>
      </Message>
      <p className='text-muted-foreground text-xs leading-5'>
        الصوت يمشي مع الزمن الحقيقي — الشكل ينعكس مع المحادثة، الزمن لا ينعكس أبدًا.
      </p>
    </div>
  );
}

'use client';

import { useEffect, useMemo, useState } from 'react';

import { VoiceNoteBubble } from '@/components/ui/voice-note-bubble';
import { Message, MessageAvatar, MessageContent, MessageTimestamp } from '@/components/ui/message';
import { formatClock, seededRandom } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'thread', title: 'Inside a message thread', component: 'VoiceNoteThread' },
  { id: 'states', title: 'Playback honesty: with and without peaks', component: 'VoiceNoteStates' }
];

/**
 * A synthetic voice note: speech-like amplitude bursts encoded as a real
 * PCM16 WAV, with peaks measured from the SAME samples — the demo waveform
 * is the recording's true loudness shape, exactly like a captured note.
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
  let energy = 0;
  let phase = 0;
  const peaks: number[] = [];
  let windowMax = 0;
  for (let index = 0; index < count; index += 1) {
    // Syllable bursts with quiet gaps — the voice-note shape.
    if (random() < 0.008) energy = 0.4 + random() * 0.5;
    energy *= 0.9992;
    phase += 0.08 + random() * 0.02;
    const sample = Math.sin(phase * Math.PI * 2) * energy * (0.6 + random() * 0.4);
    samples[index] = Math.round(sample * 32767 * 0.8);
    windowMax = Math.max(windowMax, Math.abs(sample));
    if ((index + 1) % (rate / 10) === 0) {
      peaks.push(Math.min(1, windowMax));
      windowMax = 0;
    }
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
 * The anatomy demo: voice notes riding the message cascade. Two consecutive
 * notes from the customer zip into a grouping run (watch the corners), the
 * reply carries one back, and the physical-time readout never mirrors even
 * in the RTL thread — flip the preview direction and check.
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
      <p className='text-muted-foreground text-xs'>
        Press play: the bright portion of the waveform is the played fraction, painted straight from
        the audio clock — zero React renders per frame. Click the waveform to seek; focus it and the
        arrow keys walk it too, announcing each position in seconds.
      </p>
    </div>
  );
}

/**
 * The honesty contract: peaks are data the capture produced, never invented
 * decoration. The first note carries measured peaks; the second is the same
 * audio with peaks unknown — it stays playable but renders a flat baseline
 * and refuses a seek surface, because guessing loudness would be a lie.
 */
export function VoiceNoteStates() {
  const note = useSynthVoiceNote(31, 2.8);
  return (
    <div className='w-full max-w-md space-y-3'>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Peaks committed at capture time</p>
        {note.url ? (
          <VoiceNoteBubble src={note.url} peaks={note.peaks} durationMs={note.durationMs} />
        ) : null}
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>
          Same audio, peaks unknown — flat baseline, no fake seek
        </p>
        {note.url ? <VoiceNoteBubble src={note.url} durationMs={note.durationMs} /> : null}
      </div>
    </div>
  );
}

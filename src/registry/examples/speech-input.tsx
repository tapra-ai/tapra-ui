'use client';

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

import { appendTranscript, SpeechInput } from '@/components/ui/speech-input';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'basic', title: 'Fake provider, controlled wiring', component: 'SpeechInputBasic' },
  { id: 'mic-levels', title: 'Real microphone levels', component: 'SpeechInputMicLevels' }
];

/**
 * A deliberately mixed Derja/French stream — the text shape every Tunisian
 * dictation product actually sees, code-switched mid-sentence.
 */
const SCRIPT = [
  'أهلا،',
  'je',
  'veux',
  'confirmer',
  'الـ',
  'rendez-vous',
  'متاع',
  'demain',
  'إن',
  'شاء',
  'الله،',
  'w',
  'ba3d',
  'نبعثلك',
  'le',
  'devis',
  'final.'
];

/**
 * Simulates a streaming transcription provider: partial words arrive into
 * `tentative`, batches finalize into the text through the same smart-join the
 * library exports. A REAL provider wires identically — partials into the
 * tentative prop, finals appended onto the controlled value — which is the
 * entire point: SpeechInput has no idea who produces the words.
 */
function useFakeProvider({
  dictating,
  setDictating,
  setText,
  setTentative
}: {
  dictating: boolean;
  setDictating: (next: boolean) => void;
  setText: Dispatch<SetStateAction<string>>;
  setTentative: (next: string) => void;
}) {
  useEffect(() => {
    if (!dictating) {
      setTentative('');
      return;
    }
    let wordIndex = 0;
    let pending: string[] = [];
    const flush = () => {
      if (!pending.length) return;
      const final = pending.join(' ');
      pending = [];
      // Controlled wiring: the PARENT composes finals onto the value.
      setText((current) => appendTranscript(current, final));
      setTentative('');
    };
    const timer = setInterval(() => {
      if (wordIndex >= SCRIPT.length) {
        flush();
        setDictating(false);
        return;
      }
      pending.push(SCRIPT[wordIndex] ?? '');
      wordIndex += 1;
      // Every fourth word finalizes; the rest sit in the ghost overlay.
      if (pending.length >= 4) flush();
      else setTentative(pending.join(' '));
    }, 380);
    return () => clearInterval(timer);
  }, [dictating, setDictating, setText, setTentative]);
}

/**
 * Controlled wiring end to end: the parent owns the text, owns the dictating
 * flag, and feeds partials. Note the manual-edit contract for free — type
 * mid-dictation and the session ends itself.
 */
export function SpeechInputBasic() {
  const [text, setText] = useState('');
  const [dictating, setDictating] = useState(false);
  const [tentative, setTentative] = useState('');

  useFakeProvider({ dictating, setDictating, setText, setTentative });

  return (
    <div className='w-full max-w-xl space-y-3'>
      <SpeechInput
        value={text}
        onValueChange={setText}
        dictating={dictating}
        onDictatingChange={setDictating}
        tentative={tentative}
        placeholder='Click the mic, or just type…'
        labels={{ input: 'Message' }}
      />
      <p className='text-muted-foreground text-xs leading-5'>
        The words above come from a <code>setInterval</code> fake — partials in the ghost overlay,
        finals smart-joined into the text. Derja and French mix mid-sentence and the overlay follows
        the input direction. Type anything mid-dictation: the session ends and your edit wins.
      </p>
    </div>
  );
}

/**
 * Same fake transcription, but the mic button now shows REAL input levels:
 * the stream is captured with useMicrophoneStream and analyzed through the
 * shared binding contract. In a real app this exact stream also feeds the
 * speech recognizer — the visualizer never opens its own microphone.
 */
export function SpeechInputMicLevels() {
  const [text, setText] = useState('');
  const [dictating, setDictating] = useState(false);
  const [tentative, setTentative] = useState('');

  const { stream, permission } = useMicrophoneStream({ active: dictating });
  const { binding } = useStreamAnalyser(stream);

  useFakeProvider({ dictating, setDictating, setText, setTentative });

  return (
    <div className='w-full max-w-xl space-y-3'>
      <SpeechInput
        value={text}
        onValueChange={setText}
        dictating={dictating}
        onDictatingChange={setDictating}
        tentative={tentative}
        binding={binding}
        placeholder='Dictation with live input level…'
        labels={{ input: 'Message' }}
      />
      <p className='text-muted-foreground text-xs leading-5'>
        {permission === 'denied'
          ? 'Microphone permission denied — dictation still works, the level indicator simply stays a stop square.'
          : 'Speak while dictating: the three bars inside the mic button are your real input level, written imperatively — zero React renders per frame.'}
      </p>
    </div>
  );
}

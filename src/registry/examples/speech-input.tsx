'use client';

import { useEffect, useState, type Dispatch, type KeyboardEvent, type SetStateAction } from 'react';

import { appendTranscript, SpeechInput } from '@/components/ui/speech-input';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'basic', title: 'Fake provider, controlled wiring', component: 'SpeechInputBasic' },
  { id: 'mic-levels', title: 'Real microphone levels', component: 'SpeechInputMicLevels' },
  { id: 'enter-submit', title: 'Enter submits — IME-safe', component: 'SpeechInputEnterSubmit' }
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
 * Simulates a streaming transcription provider: the current word grows into
 * `tentative` character by character the way live partials do, batches
 * finalize into the text through the same smart-join the library exports. A
 * REAL provider wires identically — partials into the tentative prop, finals
 * appended onto the controlled value — which is the entire point: SpeechInput
 * has no idea who produces the words.
 *
 * Text slicing goes through Array.from: surrogate pairs must never split
 * mid-glyph, and library code iterates strings safely everywhere.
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
    let charIndex = 0;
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
      const word = SCRIPT[wordIndex] ?? '';
      const letters = Array.from(word);
      charIndex += 2;
      if (charIndex < letters.length) {
        // The word is still forming: pending words plus the partial fragment
        // are the ghost — this is what live ASR partials look like.
        setTentative([...pending, letters.slice(0, charIndex).join('')].join(' '));
        return;
      }
      // Word complete: it joins the pending batch.
      pending.push(word);
      wordIndex += 1;
      charIndex = 0;
      // Every fourth word finalizes; the rest sit in the ghost overlay.
      if (pending.length >= 4) flush();
      else setTentative(pending.join(' '));
    }, 110);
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
      <p dir='auto' className='text-muted-foreground text-xs leading-5'>
        The words above come from a <code>setInterval</code> fake — partials grow in the ghost
        overlay, finals smart-join into the text. Derja and French mix mid-sentence and the overlay
        follows the input direction. Type anything mid-dictation: the session ends and your edit
        wins. Press Escape while dictating to stop listening.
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
      <p dir='auto' className='text-muted-foreground text-xs leading-5'>
        {permission === 'denied'
          ? 'Microphone permission denied — dictation still works, the level indicator simply stays a stop square.'
          : 'Speak while dictating: the three bars inside the mic button are your real input level, written imperatively — zero React renders per frame.'}
      </p>
    </div>
  );
}

/**
 * The wiring every chat-style consumer needs: Enter sends the draft. Two
 * details carry the whole demo:
 *
 * - `event.nativeEvent.isComposing` — the Enter that CONFIRMS an IME
 *   composition (Japanese, Chinese, Korean, Arabic transliteration…) must
 *   never send. Without the guard, East-Asian users send half-composed text.
 * - Dictation composes into the same draft: send takes everything committed
 *   so far, and the session ends with it.
 */
export function SpeechInputEnterSubmit() {
  const [draft, setDraft] = useState('');
  const [dictating, setDictating] = useState(false);
  const [tentative, setTentative] = useState('');
  const [sent, setSent] = useState<string[]>([]);

  useFakeProvider({ dictating, setDictating, setText: setDraft, setTentative });

  const submit = () => {
    const message = draft.trim();
    if (!message) return;
    setSent((current) => [...current, message]);
    setDraft('');
    setDictating(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // THE IME guard: composition-confirm Enter is not a send.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='space-y-1.5'>
        {sent.length === 0 ? (
          <p dir='auto' className='text-muted-foreground text-xs leading-5 italic'>
            Sent messages land here. Dictate or type, then press Enter.
          </p>
        ) : (
          sent.map((message, index) => (
            // dir=auto per message: sent Derja reads right-to-left even inside
            // an LTR conversation surface.
            <div
              key={`${index}-${message.slice(0, 12)}`}
              dir='auto'
              className='bg-muted w-fit max-w-full rounded-lg px-2.5 py-1.5 text-sm break-words whitespace-pre-wrap'
            >
              {message}
            </div>
          ))
        )}
      </div>
      <SpeechInput
        value={draft}
        onValueChange={setDraft}
        dictating={dictating}
        onDictatingChange={setDictating}
        tentative={tentative}
        onKeyDown={handleKeyDown}
        enterKeyHint='send'
        placeholder='Message…'
        labels={{ input: 'Message' }}
      />
      <p dir='auto' className='text-muted-foreground text-xs leading-5'>
        Enter sends — except while an IME composition is open, where Enter belongs to the candidate
        window. The guard is one line in the consumer&rsquo;s keydown; the component&rsquo;s own
        Escape handling is guarded the same way internally.
      </p>
    </div>
  );
}

'use client';

import { useEffect, useState, type Dispatch, type KeyboardEvent, type SetStateAction } from 'react';

import { appendTranscript, SpeechInput } from '@/components/ui/speech-input';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'basic', title: 'The canonical dictation field', component: 'SpeechInputBasic' },
  { id: 'states', title: 'The state machine, side by side', component: 'SpeechInputStates' },
  { id: 'mic-levels', title: 'Real microphone levels', component: 'SpeechInputMicLevels' },
  { id: 'bidi', title: 'RTL composition', component: 'SpeechInputBidi' },
  { id: 'error', title: 'Error and recovery', component: 'SpeechInputErrorRecovery' },
  { id: 'enter-submit', title: 'Enter submits — IME-safe', component: 'SpeechInputEnterSubmit' }
];

/* Instrument-grade caption: mono, uppercase, tracked — the component's vitals,
   never prose. Numbers are physical: dir=ltr, tabular figures. Arabic captions
   are Arabic typography instead: no letter tracking (spacing breaks the
   joining), no uppercase transform. */
function Caption({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      dir='ltr'
      className={`text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase tabular-nums ${className}`}
    >
      {children}
    </span>
  );
}

function ArabicCaption({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <span className={`text-muted-foreground text-[11px] ${className}`}>{children}</span>;
}

/**
 * A deliberately mixed Derja/French stream — the text shape every Tunisian
 * dictation product actually sees, code-switched mid-sentence.
 */
const SCRIPT_MIXED = [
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
 * An RTL-anchored stream: Arabic runs first, so the input resolves RTL and
 * the French words that follow sit inside it as embedded LTR islands — the
 * bidi stress case the ghost overlay exists for.
 */
const SCRIPT_RTL = [
  'نحب',
  'نأكد',
  'الـ',
  'rendez-vous',
  'متاع',
  'demain',
  'الساعة',
  'اثنين،',
  'w',
  'ba3d',
  'نبعثلك',
  'le',
  'devis'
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
  setTentative,
  script = SCRIPT_MIXED,
  continuous = false,
  enabled = true
}: {
  dictating: boolean;
  setDictating: (next: boolean) => void;
  setText: Dispatch<SetStateAction<string>>;
  setTentative: (next: string) => void;
  /** The word stream to speak. */
  script?: string[];
  /** Loop forever instead of finalizing at the script's end — for pinned
      states that must never finish talking. A loop restart resets the text,
      so the cycle reads as a fresh utterance, never an endless append. */
  continuous?: boolean;
  /** False mutes the provider entirely (an errored session speaks nothing). */
  enabled?: boolean;
}) {
  useEffect(() => {
    if (!dictating || !enabled) {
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
      if (wordIndex >= script.length) {
        flush();
        if (!continuous) {
          setDictating(false);
          return;
        }
        // The loop: end the utterance, breathe, start a fresh one on a clean
        // field — the pinned state keeps talking without growing unbounded.
        wordIndex = 0;
        charIndex = 0;
        setText('');
        return;
      }
      const word = script[wordIndex] ?? '';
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
  }, [dictating, setDictating, setText, setTentative, script, continuous, enabled]);
}

/* ------------------------------------------------------------------------ */
/*  Canonical                                                                 */
/* ------------------------------------------------------------------------ */

/**
 * The canonical thing, perfectly framed: one field at the size it ships at.
 * Controlled wiring end to end — the parent owns the text, owns the dictating
 * flag, and feeds partials. Press the mic: the border picks up the voice
 * accent, partials grow in the ghost overlay, finals smart-join into the
 * text — Derja and French mixing mid-sentence while the overlay follows the
 * input's own direction resolution. Type anything mid-dictation: the session
 * ends and your edit wins. Escape while dictating stops listening.
 */
export function SpeechInputBasic() {
  const [text, setText] = useState('');
  const [dictating, setDictating] = useState(false);
  const [tentative, setTentative] = useState('');

  useFakeProvider({ dictating, setDictating, setText, setTentative });

  return (
    <div className='w-full max-w-xl space-y-2.5'>
      <SpeechInput
        value={text}
        onValueChange={setText}
        dictating={dictating}
        onDictatingChange={setDictating}
        tentative={tentative}
        placeholder='Click the mic, or just type…'
        labels={{ input: 'Message' }}
        hint={
          dictating
            ? 'Listening — partials arrive as the dimmed suffix; finals commit in place'
            : undefined
        }
      />
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>click the mic · escape stops · typing wins</Caption>
        <Caption>mixed-script stream · dir=auto</Caption>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  States, side by side                                                      */
/* ------------------------------------------------------------------------ */

/**
 * The machine's whole vocabulary in one column: rest, content, the live
 * capture moment, the failure, the inert surface. The listening row is a
 * real session on a continuous loop — press its mic and the dictation is
 * yours: the border carries the voice accent, the ghost suffix lands where
 * the text ends, the stop surface answers the press. Every row is a working
 * field, never a screenshot of one.
 */
export function SpeechInputStates() {
  return (
    <div className='w-full max-w-xl space-y-5'>
      <IdleRow />
      <FilledRow />
      <ListeningRow />
      <FailedRow />
      <div className='space-y-1.5'>
        <Caption>disabled · inert surface</Caption>
        <SpeechInput
          defaultValue='A draft waiting for its owner'
          disabled
          labels={{ input: 'Message' }}
        />
      </div>
    </div>
  );
}

function IdleRow() {
  const [text, setText] = useState('');
  return (
    <div className='space-y-1.5'>
      <Caption>idle · at rest</Caption>
      <SpeechInput
        value={text}
        onValueChange={setText}
        placeholder='Nothing yet — the field waits'
        labels={{ input: 'Message' }}
      />
    </div>
  );
}

function FilledRow() {
  const [text, setText] = useState('نبعثلك التفاصيل بعد لقاء الغد');
  return (
    <div className='space-y-1.5'>
      <Caption>idle · content owned, direction resolved</Caption>
      <SpeechInput
        value={text}
        onValueChange={setText}
        placeholder='Message…'
        labels={{ input: 'Message' }}
      />
    </div>
  );
}

function ListeningRow() {
  const [text, setText] = useState('');
  const [dictating, setDictating] = useState(false);
  const [tentative, setTentative] = useState('');

  useFakeProvider({
    dictating,
    setDictating,
    setText,
    setTentative,
    continuous: true
  });

  return (
    <div className='space-y-1.5'>
      <Caption>listening · press the mic — live loop</Caption>
      <SpeechInput
        value={text}
        onValueChange={setText}
        dictating={dictating}
        onDictatingChange={setDictating}
        tentative={tentative}
        labels={{ input: 'Message' }}
        hint={dictating ? 'The continuous script loops; the field resets each utterance' : undefined}
      />
    </div>
  );
}

function FailedRow() {
  const [text, setText] = useState('The draft survives the failure');
  return (
    <div className='space-y-1.5'>
      <Caption>error · nothing lost, retry invited</Caption>
      <SpeechInput
        value={text}
        onValueChange={setText}
        labels={{ input: 'Message' }}
        hint={
          <span className='text-destructive'>
            Microphone unreachable — your text is intact. Press the mic to try again.
          </span>
        }
      />
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Real microphone levels                                                    */
/* ------------------------------------------------------------------------ */

/**
 * Same fake transcription, but the meter is REAL input level: the stream is
 * captured with useMicrophoneStream and analyzed through the shared binding
 * contract. Speak while dictating and watch the sentence compose in layers —
 * the three bars inside the button dance, and the field's outline swells on
 * the same envelope: one measurement, two surfaces, zero React renders per
 * frame. In a real app this exact stream also feeds the speech recognizer —
 * the visualizer never opens its own microphone.
 */
export function SpeechInputMicLevels() {
  const [text, setText] = useState('');
  const [dictating, setDictating] = useState(false);
  const [tentative, setTentative] = useState('');

  const { stream, permission } = useMicrophoneStream({ active: dictating });
  const { binding } = useStreamAnalyser(stream);

  useFakeProvider({ dictating, setDictating, setText, setTentative });

  return (
    <div className='w-full max-w-xl space-y-2.5'>
      <SpeechInput
        value={text}
        onValueChange={setText}
        dictating={dictating}
        onDictatingChange={setDictating}
        tentative={tentative}
        binding={binding}
        placeholder='Dictation with live input level…'
        labels={{ input: 'Message' }}
        hint={
          dictating && binding?.node
            ? 'Speak — the bars and the field edge answer the same envelope'
            : undefined
        }
      />
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>
          {permission === 'denied'
            ? 'mic denied — dictation works, the meter rests'
            : 'speak while dictating · the field edge answers'}
        </Caption>
        <Caption>one envelope · zero renders</Caption>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  RTL composition                                                           */
/* ------------------------------------------------------------------------ */

/**
 * Direction honesty as a lived composition, inside an RTL surface: the field
 * starts from committed Arabic — the input resolves RTL, the placeholder and
 * caret anchor to the right, the mic button correctly sits at the reading
 * END (the physical left). Dictation then continues with embedded French
 * islands inside the Arabic sentence: the ghost suffix parks exactly where
 * the text ends in every mix, because it is measured off the mirror, never
 * computed. Flip the frame's direction toggle for the inverse composition.
 */
export function SpeechInputBidi() {
  const [text, setText] = useState('أهلا،');
  const [dictating, setDictating] = useState(false);
  const [tentative, setTentative] = useState('');

  useFakeProvider({ dictating, setDictating, setText, setTentative, script: SCRIPT_RTL });

  return (
    <div dir='rtl' className='w-full max-w-xl space-y-2.5'>
      <div className='flex items-baseline justify-between gap-3'>
        <ArabicCaption>املأ بالصوت — الكلمات تتبع اتجاه الجملة</ArabicCaption>
        <ArabicCaption>الزرّ في آخر السطر، مثل ما تقرأ</ArabicCaption>
      </div>
      <SpeechInput
        value={text}
        onValueChange={setText}
        dictating={dictating}
        onDictatingChange={setDictating}
        tentative={tentative}
        placeholder='اكتب أو احكي…'
        labels={{ input: 'الرسالة' }}
      />
      <p className='text-muted-foreground text-xs leading-5'>
        الجملة تبدأ عربي — النص يثبت يمين والكلمات الفرنسية تدخل جوّاها جزرًا صغيرة، والظلّ يوصل
        دائمًا حيث يقف النص الحقيقي.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Error and recovery                                                        */
/* ------------------------------------------------------------------------ */

/**
 * Composed honesty for the failure a real provider eventually has: the first
 * press simulates a provider that never answers — after a beat the session
 * ends, and the truth lands under the field in destructive ink, next to the
 * intact draft. Nothing is lost, nothing is hidden, and the retry is one
 * press away: the second attempt connects and the dictation flows. The
 * status line is the consumer's own `hint` — the component renders it, the
 * wiring decides what honesty says.
 */
export function SpeechInputErrorRecovery() {
  const [text, setText] = useState('The draft I typed before all of this');
  const [dictating, setDictating] = useState(false);
  const [tentative, setTentative] = useState('');
  const [failures, setFailures] = useState(0);
  const [failing, setFailing] = useState(false);

  useFakeProvider({ dictating, setDictating, setText, setTentative, enabled: !failing });

  useEffect(() => {
    if (!failing) return;
    // The silence: long enough for the press to feel answered-by-nothing,
    // short enough that the failure lands while the user still watches.
    const timer = window.setTimeout(() => {
      setFailing(false);
      setFailures((count) => count + 1);
      setDictating(false);
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [failing]);

  return (
    <div className='w-full max-w-xl space-y-2.5'>
      <SpeechInput
        value={text}
        onValueChange={setText}
        dictating={dictating}
        onDictatingChange={(next) => {
          if (next && failures === 0) {
            // The first session of the demo is the doomed one: it starts
            // honestly, then the provider goes silent on schedule above.
            setFailing(true);
          }
          setDictating(next);
        }}
        tentative={tentative}
        placeholder='Try to dictate — the first attempt fails…'
        labels={{ input: 'Message' }}
        hint={
          failures > 0 && !dictating ? (
            <span className='text-destructive'>
              Provider unreachable — nothing lost. Press the mic again to retry.
            </span>
          ) : failing ? (
            'Connecting — the provider is not answering'
          ) : dictating ? (
            'Recovered — the retry streams like nothing happened'
          ) : undefined
        }
      />
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>first press fails · second connects</Caption>
        <Caption>draft intact throughout</Caption>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Enter submits — IME-safe                                                  */
/* ------------------------------------------------------------------------ */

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
          <Caption>sent messages land here · dictate or type, then enter</Caption>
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
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>enter sends · composition-enter never does</Caption>
        <Caption>the guard is one line of wiring</Caption>
      </div>
    </div>
  );
}

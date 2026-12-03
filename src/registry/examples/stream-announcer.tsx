'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { StreamAnnouncer } from '@/components/ui/stream-announcer';
import { extractCompleteSentences } from '@/lib/voice-core';

export const demoMeta = [
  {
    id: 'streaming',
    title: 'Tokens in, sentences out — the canonical stream',
    component: 'AnnouncerStreaming'
  },
  {
    id: 'coalescing',
    title: 'The worst-case token cascade, coalesced',
    component: 'AnnouncerCoalescing'
  },
  {
    id: 'interrupt',
    title: 'Barge-in: the dead reply goes silent',
    component: 'AnnouncerInterrupt'
  },
  {
    id: 'error',
    title: 'A stream that fails mid-sentence',
    component: 'AnnouncerError'
  },
  {
    id: 'politeness',
    title: 'Polite vs assertive — the live-region contract',
    component: 'AnnouncerPoliteness'
  },
  {
    id: 'arabic',
    title: 'Arabic announcements, natively',
    component: 'AnnouncerArabic'
  }
];

/* Utterance arrival rows ONLY: a row appearing in the monitor IS a speech
   event, so its rise carries information — the exact shape of the streaming
   arrival exception. Scoped to the monitor, plays once per mount, parked
   under reduced motion: the row simply IS there, nothing lost. */
const MONITOR_CSS = `
@keyframes tapra-announcer-utterance-in {
  from {
    opacity: 0;
    translate: 0 3px;
  }
  to {
    opacity: 1;
    translate: 0 0;
  }
}
[data-slot='speech-monitor'] [data-slot='utterance'] {
  animation: tapra-announcer-utterance-in 150ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='speech-monitor'] [data-slot='utterance'] {
    animation: none;
  }
}
`;

/* ————————————————————————————————————————————————————————————————
 * Shared corpus. The restaurant thread this library's demos share —
 * a real confirmation reply, code-switched the way a Tunisian agent
 * actually talks, carrying every trap the sentence extractor exists
 * for: a decimal mid-token dot ("3.5"), Arabic punctuation (؟), and
 * direction changes at sentence boundaries.
 * ———————————————————————————————————————————————————————————————— */
const REPLY =
  'تمام، الحجز متاعك تثبت عند El Ali. The table seats four, terrace side, free at 20h00. ' +
  'ننصحك بـ A4 — the quietest corner after 19h. The driver reaches you in 3.5 minutes, give or take. ' +
  'تحب نبعثلك التفاصيل بالsms؟ Merci et à demain!';

const AR_REPLY =
  'تمام، ثبتت الحجز متاعك في restaurant El Ali. الطاولة A4 متاع أربعة، في التراس، على 20h00. ' +
  'السائق يوصلك في 3.5 دقائق تقريبا. نبعثلك التفاصيل بالsms؟';

const ERROR_REPLY = 'La table A4 est bien libre à 20h00. Je vérifie la confirmation auprès du restau';
const ERROR_MESSAGE = 'The connection dropped mid-reply. Please try again.';

/* ------------------------------------------------------------------------ */
/*  Instrument chrome                                                        */
/* ------------------------------------------------------------------------ */

function MicroLabel({ children }: { children: ReactNode }) {
  return (
    <span
      dir='auto'
      className='text-muted-foreground shrink-0 font-mono text-[10px] font-medium tracking-[0.14em] whitespace-nowrap uppercase select-none'
    >
      {children}
    </span>
  );
}

const DEMO_BUTTON =
  'border-border bg-card text-foreground hover:bg-muted focus-visible:ring-ring/50 inline-flex h-7 shrink-0 items-center rounded-md border px-2.5 font-mono text-[11px] tracking-[0.02em] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:duration-100 focus-visible:ring-2 focus-visible:outline-none active:scale-[0.97] active:duration-[110ms] disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none motion-reduce:active:scale-100';

function DemoButton({
  children,
  tone,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'destructive' }) {
  return (
    <button
      type='button'
      className={
        tone === 'destructive'
          ? DEMO_BUTTON +
            ' border-destructive/40 text-destructive hover:bg-destructive/10 dark:hover:bg-destructive/20'
          : DEMO_BUTTON
      }
      {...props}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------------ */
/*  The speech mirror — demo-side ONLY                                       */
/*                                                                            */
/*  The announcer renders nothing visible: its output exists only inside    */
/*  assistive technology. The monitor below watches the live region's DOM   */
/*  with a MutationObserver and logs exactly the additions a screenreader   */
/*  receives — same nodes, same order, same timing. It is a SIMULATION of   */
/*  speech, honest about its limits: the log proves what the region         */
/*  committed, while what a given screenreader finally says (voice, pauses, */
/*  interruptions) is the AT's own rendering. Nothing here ships with the   */
/*  component; the mirror is documentation, not machinery.                  */
/* ------------------------------------------------------------------------ */

interface Utterance {
  seq: number;
  /** performance.now() at the moment the node committed — the demo engine
      owns the shared clock and rebases it; the mirror never invents one. */
  epoch: number;
  text: string;
  lang: string | null;
  dir: 'rtl' | 'ltr';
}

function useSpeechMirror() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [utterances, setUtterances] = useState<Utterance[]>([]);
  const accRef = useRef<Utterance[]>([]);
  const seqRef = useRef(0);

  const clear = useCallback(() => {
    accRef.current = [];
    seqRef.current = 0;
    setUtterances([]);
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const region = host.querySelector('[data-slot="stream-announcer"]');
    if (!region) return;
    const observer = new MutationObserver((mutations) => {
      const epoch = performance.now();
      let added = false;
      for (const mutation of mutations) {
        mutation.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement && node.tagName === 'SPAN') {
            seqRef.current += 1;
            accRef.current = [
              ...accRef.current,
              {
                seq: seqRef.current,
                epoch,
                text: node.textContent ?? '',
                lang: node.getAttribute('lang'),
                dir: getComputedStyle(node).direction as 'rtl' | 'ltr'
              }
            ];
            added = true;
          }
        });
      }
      if (added) setUtterances(accRef.current);
    });
    observer.observe(region, { childList: true });
    return () => observer.disconnect();
  }, []);

  return { hostRef, utterances, clear };
}

/**
 * The visualization panel. Three honest instruments in one frame:
 *
 * - the timeline: every write the app committed (short ticks) against every
 *   utterance the region committed (tall marks), one shared clock — the
 *   coalescing ratio made spatial;
 * - the counters: the same ratio as exact integers, tabular, mono;
 * - the utterance log: each addition as the AT received it — timestamp,
 *   voice tag when the sentence is Arabic-script (the screenreader switches
 *   synthesizers there), and the text resolving its own direction.
 *
 * Labeled as what it is: a simulation of speech, not the component. The
 * StreamAnnouncer itself never renders a pixel of this.
 */
function SpeechMonitor({
  utterances,
  writeEpochs,
  t0,
  caption,
  emptyHint = 'Nothing yet — a sentence speaks only when its punctuation closes.',
  windowMs = 5000,
  children
}: {
  utterances: Utterance[];
  /** performance.now() epochs of every write the app committed to `text`. */
  writeEpochs: number[];
  /** performance.now() epoch of the run's zero — the demo engine owns the
      clock; the monitor only measures against it. */
  t0: number;
  caption?: string;
  emptyHint?: string;
  /** Timeline scale floor in ms — sized to the demo's run length so tick
      positions never rescale mid-run: what lands stays where it landed. */
  windowMs?: number;
  /** Extra header content (attribute inspector, counters override…). */
  children?: ReactNode;
}) {
  const logRef = useRef<HTMLOListElement | null>(null);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [utterances.length]);

  // Fixed-scale mapping: the floor covers the whole run, so a tick's
  // position is final the moment it lands — a timeline whose history
  // compresses under itself is noise, not evidence. Only an overrun of
  // the floor rescales, once, at the edge.
  const writeTimes = writeEpochs.map((epoch) => epoch - t0);
  const utteranceTimes = utterances.map((u) => u.epoch - t0);
  const lastT = Math.max(
    windowMs,
    ...writeTimes.map((t) => t + 200),
    ...utteranceTimes.map((t) => t + 200)
  );
  const position = (t: number) => `${Math.min(100, Math.max(0, (t / lastT) * 100)).toFixed(2)}%`;

  return (
    <div
      data-slot='speech-monitor'
      className='border-border bg-card overflow-hidden rounded-lg border'
    >
      <div className='border-border flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-3 py-2'>
        <span className='text-muted-foreground font-mono text-[10px] font-medium tracking-[0.14em] uppercase select-none'>
          Simulation — what assistive technology speaks
        </span>
        <span className='text-muted-foreground font-mono text-[10px] tabular-nums select-none'>
          {writeTimes.length} writes → {utterances.length} utterance
          {utterances.length === 1 ? '' : 's'}
        </span>
      </div>
      {/* Media time is physical: the timeline is dir-ltr internally no
          matter the page direction — earlier is left, later is right,
          the way every instrument in the library reads time. */}
      <div dir='ltr' className='border-border relative h-9 border-b' aria-hidden='true'>
        {writeTimes.map((t, index) => (
          <span
            key={`w${index}`}
            className='bg-muted-foreground/35 absolute bottom-0 h-2 w-px'
            style={{ left: position(t) }}
          />
        ))}
        {utterances.map((u) => (
          <span
            key={u.seq}
            className='bg-primary absolute bottom-0 h-4 w-0.5'
            style={{ left: position(u.epoch - t0) }}
          />
        ))}
      </div>
      <ol
        ref={logRef}
        className='max-h-44 space-y-1.5 overflow-y-auto px-3 py-2.5'
        aria-label='Simulated speech log'
      >
        {utterances.length === 0 ? (
          <li className='text-muted-foreground text-xs italic'>{emptyHint}</li>
        ) : (
          utterances.map((u) => (
            <li key={u.seq} data-slot='utterance' className='flex min-w-0 items-baseline gap-2.5'>
              <span
                dir='ltr'
                className='text-muted-foreground w-10 shrink-0 text-end font-mono text-[10px] tabular-nums select-none'
              >
                {((u.epoch - t0) / 1000).toFixed(1)}s
              </span>
              {/* The voice-tag slot is fixed-width whether or not a tag
                  fills it: utterance text must share one left edge down the
                  log — a ragged start line reads as noise, not rhythm. */}
              <span className='flex w-6 shrink-0 justify-start'>
                {u.lang === 'ar' ? (
                  <span className='bg-primary/10 text-primary rounded-sm px-1 font-mono text-[9px] font-medium tracking-[0.08em] uppercase select-none'>
                    ar
                  </span>
                ) : null}
              </span>
              <span dir='auto' className='min-w-0 flex-1 text-start text-[13px] leading-5 break-words'>
                {u.text}
              </span>
            </li>
          ))
        )}
      </ol>
      {children}
      {caption ? (
        <p className='text-muted-foreground border-border border-t px-3 py-2 text-xs leading-5'>
          {caption}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The wire panel's text, rendered the way a real chat surface would carry
 * it: split into its sentences (plus the in-flight tail) with direction
 * resolved per sentence, never as one raw mixed-script blob. A blob would
 * render the bidi-jumbled mush no product actually shows — and the demo's
 * contrast (readable text vs clean speech) must be honest on both sides.
 * `strike` marks a character range as dead-on-the-wire (the barge-in demo's
 * late tokens). Boundary letters are irrelevant at these sizes.
 */
function WireText({ text, strike }: { text: string; strike?: [number, number] | null }) {
  if (!text) return <>{'—'}</>;
  const { sentences, consumed } = extractCompleteSentences(text);
  const pieces = [...sentences];
  if (consumed < text.length) pieces.push(text.slice(consumed));
  let cursor = 0;
  let key = 0;
  const spans: Array<{ key: number; chunk: string; dead: boolean }> = [];
  for (const piece of pieces) {
    const start = text.indexOf(piece, cursor);
    if (start === -1) continue;
    const end = start + piece.length;
    cursor = end;
    if (strike && strike[1] > start && strike[0] < end) {
      // The piece overlaps the dead range: split it at the strike edges.
      const deadFrom = Math.max(start, strike[0]) - start;
      const deadTo = Math.min(end, strike[1]) - start;
      const live = piece.slice(0, deadFrom);
      const dead = piece.slice(deadFrom, deadTo);
      const after = piece.slice(deadTo);
      if (live) {
        key += 1;
        spans.push({ key, chunk: live, dead: false });
      }
      if (dead) {
        key += 1;
        spans.push({ key, chunk: dead, dead: true });
      }
      if (after) {
        key += 1;
        spans.push({ key, chunk: after, dead: false });
      }
    } else {
      key += 1;
      spans.push({ key, chunk: piece, dead: false });
    }
  }
  return (
    <>
      {spans.map((span) =>
        span.dead ? (
          <span
            key={span.key}
            dir='auto'
            className='text-destructive/80 line-through decoration-destructive/50 decoration-1'
          >
            {span.chunk}
          </span>
        ) : (
          <span key={span.key} dir='auto'>
            {span.chunk}{' '}
          </span>
        )
      )}
    </>
  );
}

/* ------------------------------------------------------------------------ */
/*  The streaming engine — demo-side                                         */
/*                                                                            */
/*  Interval-driven token simulation: fixed small chunks on a fixed         */
/*  cadence, deterministic so the evidence is reproducible. Writes are      */
/*  counted and timestamped against the start of each run — they are the   */
/*  input noise the announcer exists to tame.                               */
/* ------------------------------------------------------------------------ */

function useTokenStream(source: string, { chunk = 2, ms = 40 } = {}) {
  const [text, setText] = useState('');
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);
  const [flush, setFlush] = useState(false);
  const [writeEpochs, setWriteEpochs] = useState<number[]>([]);
  /** performance.now() at the interval's first tick — the run's zero. */
  const [t0, setT0] = useState(0);
  const timerRef = useRef(0);

  const stop = useCallback(() => {
    window.clearInterval(timerRef.current);
    timerRef.current = 0;
    setRunning(false);
  }, []);

  const start = useCallback(() => {
    window.clearInterval(timerRef.current);
    // Flush must return to false in its own committed pass before the next
    // run, or the reply's end carries no edge. The click handler commits
    // this batch; the interval starts in a later macrotask.
    setFlush(false);
    setText('');
    setDone(false);
    setWriteEpochs([]);
    setRunning(true);
    window.setTimeout(() => {
      let index = 0;
      const zero = performance.now();
      setT0(zero);
      timerRef.current = window.setInterval(() => {
        index = Math.min(source.length, index + chunk);
        setText(source.slice(0, index));
        setWriteEpochs((times) => [...times, performance.now()]);
        if (index >= source.length) {
          window.clearInterval(timerRef.current);
          timerRef.current = 0;
          setRunning(false);
          setDone(true);
          setFlush(true);
        }
      }, ms);
    }, 30);
  }, [source, chunk, ms]);

  useEffect(
    () => () => {
      window.clearInterval(timerRef.current);
    },
    []
  );

  return { text, running, done, flush, writeEpochs, t0, start, stop };
}

/* ————————————————————————————————————————————————————————————————
 * 1. The canonical stream. One real reply arriving token by token —
 *    the juxtaposition the whole component exists for: what sighted
 *    users read (a growing stream) against what screenreader users
 *    hear (closed sentences, once each, in order).
 * ———————————————————————————————————————————————————————————————— */
export function AnnouncerStreaming() {
  const stream = useTokenStream(REPLY);
  const mirror = useSpeechMirror();

  const restart = () => {
    mirror.clear();
    stream.start();
  };

  return (
    <div className='w-full max-w-xl space-y-3' ref={mirror.hostRef}>
      <style>{MONITOR_CSS}</style>
      <StreamAnnouncer text={stream.text} flush={stream.flush} />
      <div className='flex flex-wrap items-center gap-x-2.5 gap-y-1.5'>
        <DemoButton onClick={restart}>{stream.text ? 'Replay stream' : 'Start stream'}</DemoButton>
        <MicroLabel>{stream.running ? 'Streaming' : stream.done ? 'Complete' : 'Idle'}</MicroLabel>
        <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
          {stream.text.length} / {REPLY.length} chars
        </span>
      </div>
      <div className='border-border bg-card rounded-lg border px-3 py-2.5'>
        <p className='text-muted-foreground mb-1 font-mono text-[10px] font-medium tracking-[0.14em] uppercase select-none'>
          What sighted users read
        </p>
        <p dir='ltr' className='m-0 min-h-5 text-start text-sm leading-6 break-words'>
          <WireText text={stream.text} />
        </p>
      </div>
      <SpeechMonitor
        utterances={mirror.utterances}
        writeEpochs={stream.writeEpochs}
        t0={stream.t0}
        caption='Watch the fourth utterance: "3.5 minutes" carries a mid-token dot that must never split the sentence. Arabic sentences switch the voice tag — the screenreader changes synthesizers exactly there. Six utterances, each spoken once: the writes-to-utterances ratio is the whole point.'
      />
    </div>
  );
}

/* ————————————————————————————————————————————————————————————————
 * 2. The coalescing proof. The hostile input: one write per token,
 *    several times per second — the cascade that turns a naive live
 *    region into a word-per-second stutter minutes behind the
 *    conversation. The timeline is the evidence: a dense field of
 *    writes against six sparse utterance marks.
 * ———————————————————————————————————————————————————————————————— */
export function AnnouncerCoalescing() {
  const stream = useTokenStream(REPLY, { chunk: 1, ms: 22 });
  const mirror = useSpeechMirror();

  return (
    <div className='w-full max-w-xl space-y-3' ref={mirror.hostRef}>
      <style>{MONITOR_CSS}</style>
      <StreamAnnouncer text={stream.text} flush={stream.flush} />
      <div className='flex flex-wrap items-center gap-x-2.5 gap-y-1.5'>
        <DemoButton
          onClick={() => {
            mirror.clear();
            stream.start();
          }}
        >
          {stream.text ? 'Replay cascade' : 'Start cascade'}
        </DemoButton>
        <MicroLabel>Worst case — one write per character</MicroLabel>
      </div>
      <SpeechMonitor
        utterances={mirror.utterances}
        writeEpochs={stream.writeEpochs}
        t0={stream.t0}
        caption='Hundreds of writes compress into one utterance per closed sentence — never a word cascade, never a swallowed sentence, and the final remainder arrives exactly once at end-of-stream. A naive aria-live region on the same stream would re-read the growing paragraph hundreds of times.'
      />
    </div>
  );
}

/* ————————————————————————————————————————————————————————————————
 * 3. Barge-in. The user interrupts mid-reply. What the monitor shows
 *    is the negative space: sentences spoken before the interrupt —
 *    and then nothing, ever again, from the dead stream. The visible
 *    panel marks honestly what died unannounced.
 * ———————————————————————————————————————————————————————————————— */
export function AnnouncerInterrupt() {
  const [text, setText] = useState('');
  const [interrupts, setInterrupts] = useState(0);
  const [running, setRunning] = useState(false);
  const [flush, setFlush] = useState(false);
  const [dropRange, setDropRange] = useState<[number, number] | null>(null);
  const [writeEpochs, setWriteEpochs] = useState<number[]>([]);
  const [t0, setT0] = useState(0);
  const timerRef = useRef(0);
  /** Latest committed text length, mirrored for the late-token timeout —
      reading state inside the updater would be impure under StrictMode. */
  const lengthRef = useRef(0);
  const mirror = useSpeechMirror();

  const start = () => {
    window.clearInterval(timerRef.current);
    mirror.clear();
    setFlush(false);
    setText('');
    lengthRef.current = 0;
    setDropRange(null);
    setWriteEpochs([]);
    setRunning(true);
    window.setTimeout(() => {
      let index = 0;
      setT0(performance.now());
      timerRef.current = window.setInterval(() => {
        index = Math.min(REPLY.length, index + 2);
        lengthRef.current = index;
        setText(REPLY.slice(0, index));
        setWriteEpochs((times) => [...times, performance.now()]);
        if (index >= REPLY.length) {
          window.clearInterval(timerRef.current);
          timerRef.current = 0;
          setRunning(false);
          setFlush(true);
        }
      }, 40);
    }, 30);
  };

  const interrupt = () => {
    const cut = lengthRef.current;
    setInterrupts((count) => count + 1);
    // Late tokens keep arriving for a beat — the wire does not stop on a
    // dime. The demo feeds them honestly; the announcer must stay silent.
    window.setTimeout(() => {
      window.clearInterval(timerRef.current);
      timerRef.current = 0;
      setRunning(false);
      const extended = Math.min(REPLY.length, lengthRef.current + 24);
      lengthRef.current = extended;
      setText(REPLY.slice(0, extended));
      setWriteEpochs((times) => [...times, performance.now()]);
      setDropRange([cut, extended]);
    }, 350);
  };

  useEffect(
    () => () => {
      window.clearInterval(timerRef.current);
    },
    []
  );

  return (
    <div className='w-full max-w-xl space-y-3' ref={mirror.hostRef}>
      <style>{MONITOR_CSS}</style>
      <StreamAnnouncer text={text} flush={flush} interruptSignal={interrupts} />
      <div className='flex flex-wrap items-center gap-x-2.5 gap-y-1.5'>
        <DemoButton onClick={start}>{text ? 'Restart reply' : 'Start reply'}</DemoButton>
        <DemoButton tone='destructive' onClick={interrupt} disabled={!running}>
          Interrupt — barge-in
        </DemoButton>
        <span className='text-muted-foreground font-mono text-[11px] tabular-nums'>
          {interrupts} {interrupts === 1 ? 'interrupt' : 'interrupts'}
        </span>
      </div>
      <div className='border-border bg-card rounded-lg border px-3 py-2.5'>
        <p className='text-muted-foreground mb-1 font-mono text-[10px] font-medium tracking-[0.14em] uppercase select-none'>
          The wire — including what arrived after the interrupt
        </p>
        <p dir='ltr' className='m-0 min-h-5 text-start text-sm leading-6 break-words'>
          <WireText text={text} strike={dropRange} />
        </p>
      </div>
      <SpeechMonitor
        utterances={mirror.utterances}
        writeEpochs={writeEpochs}
        t0={t0}
        emptyHint='Start the reply, then interrupt it: what never appears here is the point.'
        caption='Interrupt mid-stream and the monitor goes silent for good — the sentence mid-write dies unannounced, and the late tokens still arriving on the wire (struck through above) never speak. Nothing already heard repeats. Focus never moves: the announcer has no chrome to steal it with.'
      />
    </div>
  );
}

/* ————————————————————————————————————————————————————————————————
 * 4. The failing stream. The connection drops mid-sentence. The
 *    fragment never speaks — a dead reply's tail is noise — and the
 *    failure message announces in its place, in the same queue, in
 *    order. Then the retry: new text revives extraction.
 * ———————————————————————————————————————————————————————————————— */
export function AnnouncerError() {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);
  const [flush, setFlush] = useState(false);
  const [writeEpochs, setWriteEpochs] = useState<number[]>([]);
  const [t0, setT0] = useState(0);
  const timerRef = useRef(0);
  const mirror = useSpeechMirror();

  // `fresh` distinguishes a new incident from a retry: the retry keeps the
  // incident's clock and its speech history, because it IS the same story —
  // failure, error announcement, recovery, one timeline. A replayed failure
  // is a new story and starts clean.
  const start = (source: string, breakAt?: number, fresh = true) => {
    window.clearInterval(timerRef.current);
    if (fresh) {
      mirror.clear();
      setWriteEpochs([]);
    }
    setFlush(false);
    setText('');
    setError(null);
    setFailed(false);
    setRunning(true);
    window.setTimeout(() => {
      let index = 0;
      if (fresh) setT0(performance.now());
      timerRef.current = window.setInterval(() => {
        index = Math.min(breakAt ?? source.length, index + 2);
        setText(source.slice(0, index));
        setWriteEpochs((times) => [...times, performance.now()]);
        if (index >= (breakAt ?? source.length)) {
          window.clearInterval(timerRef.current);
          timerRef.current = 0;
          setRunning(false);
          if (breakAt !== undefined) {
            setFailed(true);
            setError(ERROR_MESSAGE);
          } else {
            setFlush(true);
          }
        }
      }, 40);
    }, 30);
  };

  useEffect(
    () => () => {
      window.clearInterval(timerRef.current);
    },
    []
  );

  const RETRY_REPLY = 'La confirmation est arrivée. Table A4, terrasse, 20h00 — tout est en ordre.';

  return (
    <div className='w-full max-w-xl space-y-3' ref={mirror.hostRef}>
      <style>{MONITOR_CSS}</style>
      <StreamAnnouncer text={text} error={error} flush={flush} />
      <div className='flex flex-wrap items-center gap-x-2.5 gap-y-1.5'>
        <DemoButton
          onClick={() => start(ERROR_REPLY, ERROR_REPLY.length - 6)}
          disabled={running}
        >
          {text || failed ? 'Replay failure' : 'Start fragile reply'}
        </DemoButton>
        <DemoButton onClick={() => start(RETRY_REPLY, undefined, false)} disabled={!failed}>
          Retry the reply
        </DemoButton>
        <MicroLabel>
          {running ? 'Streaming' : failed ? 'Failed' : text ? 'Recovered' : 'Idle'}
        </MicroLabel>
      </div>
      <div className='border-border bg-card rounded-lg border px-3 py-2.5'>
        <p className='text-muted-foreground mb-1 font-mono text-[10px] font-medium tracking-[0.14em] uppercase select-none'>
          What sighted users read — the stream dies mid-word
        </p>
        <p dir='ltr' className='m-0 min-h-5 text-start text-sm leading-6 break-words'>
          <WireText text={text} />
        </p>
      </div>
      <SpeechMonitor
        utterances={mirror.utterances}
        writeEpochs={writeEpochs}
        t0={t0}
        windowMs={9000}
        emptyHint='The reply will fail mid-sentence. Watch what speaks instead of the fragment.'
        caption='The first sentence speaks because it closed before the failure. The mid-word fragment never does — a dead reply’s tail is noise. The error message announces in the same queue, in order: the user hears why the reply stopped instead of silence. Retry restarts the text — the witness breaks, extraction revives, the recovery speaks normally.'
      />
    </div>
  );
}

/* ————————————————————————————————————————————————————————————————
 * 5. The politeness contract. Same stream, two regions — but the
 *    difference is not visual and the demo says so. What the panel
 *    inspects is the live CONTRACT: role and aria-* attributes,
 *    sampled from the DOM as you flip the switch. What the AT does
 *    with them — barge in versus wait its turn — is stated, never
 *    simulated.
 * ———————————————————————————————————————————————————————————————— */
export function AnnouncerPoliteness() {
  const [politeness, setPoliteness] = useState<'polite' | 'assertive'>('polite');
  const stream = useTokenStream('First sentence arrives politely. Second sentence follows it.');
  const mirror = useSpeechMirror();
  const [attrs, setAttrs] = useState<Record<string, string | null>>({});

  // Attribute inspector: read the region's live contract from the DOM,
  // re-read on every mutation — the flip updates it for real.
  useEffect(() => {
    const host = mirror.hostRef.current;
    if (!host) return;
    const region = host.querySelector('[data-slot="stream-announcer"]');
    if (!region) return;
    const read = () =>
      setAttrs({
        role: region.getAttribute('role'),
        'aria-live': region.getAttribute('aria-live'),
        'aria-atomic': region.getAttribute('aria-atomic'),
        'aria-relevant': region.getAttribute('aria-relevant')
      });
    read();
    const observer = new MutationObserver(read);
    observer.observe(region, { attributes: true });
    return () => observer.disconnect();
  }, [mirror.hostRef]);

  return (
    <div className='w-full max-w-xl space-y-3' ref={mirror.hostRef}>
      <style>{MONITOR_CSS}</style>
      <StreamAnnouncer text={stream.text} flush={stream.flush} politeness={politeness} />
      <div className='flex flex-wrap items-center gap-2.5'>
        <DemoButton
          onClick={() => {
            mirror.clear();
            stream.start();
          }}
        >
          {stream.text ? 'Replay' : 'Start stream'}
        </DemoButton>
        <div className='border-border inline-flex overflow-hidden rounded-md border'>
          {(['polite', 'assertive'] as const).map((value) => (
            <button
              key={value}
              type='button'
              onClick={() => setPoliteness(value)}
              aria-pressed={politeness === value}
              className={`h-7 px-2.5 font-mono text-[11px] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:outline-none motion-reduce:transition-none ${
                politeness === value
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {value}
            </button>
          ))}
        </div>
        <MicroLabel>Live — the attributes below are the DOM</MicroLabel>
      </div>
      <div className='border-border bg-card rounded-lg border px-3 py-2.5'>
        <p className='text-muted-foreground mb-1.5 font-mono text-[10px] font-medium tracking-[0.14em] uppercase select-none'>
          The live-region contract, sampled from the DOM
        </p>
        <dl className='m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-[11px]'>
          {Object.entries(attrs).map(([name, value]) => (
            <div key={name} className='contents'>
              <dt className='text-muted-foreground'>{name}</dt>
              <dd className='text-foreground m-0 tabular-nums'>{value ?? '—'}</dd>
            </div>
          ))}
        </dl>
      </div>
      <SpeechMonitor
        utterances={mirror.utterances}
        writeEpochs={stream.writeEpochs}
        t0={stream.t0}
        caption='The extraction is identical under both politenesses — same sentences, same order, same timing. The difference is what assistive technology may do with the channel: polite waits for the user to finish what they are doing; assertive (role="alert") cuts in front of it. That behavior belongs to the screenreader and is stated here, never simulated — conversation is polite by default because a reply that interrupts the user mid-exploration is a reply fighting its own reader.'
      />
    </div>
  );
}

/* ————————————————————————————————————————————————————————————————
 * 6. Arabic, natively. A Derja reply with Latin runs inside it — the
 *    everyday reality of the product. Every sentence resolves Arabic
 *    script, carries lang="ar" (the voice tag in the monitor), and
 *    direction resolves per sentence: the log rows right-align on
 *    their own content, Latin stays readable inside them.
 * ———————————————————————————————————————————————————————————————— */
export function AnnouncerArabic() {
  const stream = useTokenStream(AR_REPLY);
  const mirror = useSpeechMirror();

  return (
    <div className='w-full max-w-xl space-y-3' ref={mirror.hostRef}>
      <style>{MONITOR_CSS}</style>
      <StreamAnnouncer text={stream.text} flush={stream.flush} label='رد المساعد' />
      <div className='flex flex-wrap items-center gap-x-2.5 gap-y-1.5'>
        <DemoButton
          onClick={() => {
            mirror.clear();
            stream.start();
          }}
        >
          {stream.text ? 'أعد' : 'ابدأ'}
        </DemoButton>
        <MicroLabel>رد بالدارجة — RTL native</MicroLabel>
      </div>
      <div className='border-border bg-card rounded-lg border px-3 py-2.5'>
        <p className='text-muted-foreground mb-1 font-mono text-[10px] font-medium tracking-[0.14em] uppercase select-none'>
          What sighted users read
        </p>
        <p dir='rtl' className='m-0 min-h-5 text-sm leading-7 break-words'>
          <WireText text={stream.text} />
        </p>
      </div>
      <SpeechMonitor
        utterances={mirror.utterances}
        writeEpochs={stream.writeEpochs}
        t0={stream.t0}
        caption='Every sentence carries lang="ar" — the ar tags above are where the screenreader switches to an Arabic synthesizer instead of reading قفصة in an English voice. Latin runs (restaurant, A4, sms) stay embedded in the RTL flow, the decimal "3.5" never splits the sentence, and the final question closes on Arabic punctuation (؟) exactly like Latin. Rows align right on their own content — direction is resolved per utterance, never imposed.'
      />
    </div>
  );
}

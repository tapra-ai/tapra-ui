'use client';

import { useEffect, useRef, useState, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { extractCompleteSentences, firstStrongDirection } from '@/lib/voice-core';

/**
 * The screenreader bridge for streaming agent replies: a visually-hidden
 * aria-live surface that announces streaming text in SENTENCES, not tokens.
 *
 * The problem it solves is concrete: a realtime agent streams tokens several
 * times per second, and a naive `aria-live` region on the visible transcript
 * re-announces the whole growing paragraph on every token — or worse, the
 * screenreader's queue becomes a word-per-second cascade minutes behind the
 * conversation. Blind users experience every shortcut the industry takes here.
 *
 * The contract, all of it load-bearing:
 *
 * - `text` is the committed-or-streaming reply text, controlled. The announcer
 *   diffs growth against itself: complete sentences (punctuation + whitespace
 *   boundaries, Arabic and Latin) leave the buffer exactly once, in order.
 *   Incomplete tails wait: nothing is ever announced half-written — and a
 *   stream PAUSED at a terminator is still mid-write, so a terminator counts
 *   only once the next character arrives (the "3." of "3.5" never splits).
 * - Announcements are APPEND-ONLY child spans inside one `aria-live="polite"`
 *   region with explicit atomicity false: additions are what polite
 *   screenreaders announce, so a sentence is spoken exactly once and never
 *   re-read when the next one lands. Politeness matters — assertive regions
 *   barge in on the user mid-exploration.
 * - `interruptSignal` is the barge-in channel: when the user interrupts the
 *   agent, change it (a counter, a timestamp — the identity is the signal)
 *   and the queue clears instantly. Pending sentences die unannounced rather
 *   than lying about a reply the user never heard, and the announcer never
 *   steals focus to do it.
 * - A shrinking or restarting text (new reply, regeneration) resets tracking
 *   without clearing what was already announced — those sentences WERE heard;
 *   rewriting history would re-announce them. Continuity is judged on the
 *   CONSUMED prefix of the stream, not its opening characters: a reply that
 *   starts empty, or a regeneration sharing its first words with the last
 *   one, is still detected as a new stream.
 * - `flush` speaks the incomplete remainder once (reply end-of-stream).
 *   Continued growth after a flush keeps extracting sentences normally.
 * - The DOM tail is trimmed to a few sentences: screenreaders only read
 *   additions on arrival, so old nodes are dead weight, but trimming must
 *   lag well behind the announcement or a slow screenreader loses text it
 *   has not reached yet.
 *
 * Headless by design: nothing visible renders, ever. The visual transcript is
 * a separate concern (transcript-viewer, response) — this component's whole
 * job is the audible truth of the stream.
 */

export interface StreamAnnouncerProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** The streaming or committed text, controlled. Grows token by token. */
  text: string;
  /**
   * Barge-in signal: when the user interrupts the agent, change this value
   * (counter, timestamp, object identity). The pending queue clears and any
   * in-flight remainder is dropped — the interrupted reply is never spoken
   * after the user moved on.
   */
  interruptSignal?: unknown;
  /**
   * Announce the incomplete remainder once. Edge-triggered: flipping true
   * speaks the tail; further growth keeps sentence-extracting normally. The
   * edge is consumed per flip: return the prop to false before the next
   * reply's flush.
   */
  flush?: boolean;
  /**
   * Live region politeness. Default 'polite' — 'assertive' (rendered as
   * role="alert") is available for single-turn alerting surfaces but is the
   * wrong default for conversation: it interrupts whatever the user is doing
   * on every sentence.
   */
  politeness?: 'polite' | 'assertive';
  /** Accessible name of the region. Default "Agent reply". */
  label?: string;
}

/** Sentences kept in the DOM after announcement — a screenreader working
    through its queue must never lose a node it has not reached yet. */
const TRAILING_WINDOW = 8;

/**
 * Streaming guard for the sentence extractor. voice-core's
 * extractCompleteSentences is correct for COMPLETE text, where end-of-input
 * closes the final sentence. A live stream is never complete: a pause after
 * "…at 3." is mid-token ("3.5 minutes"), not a finished sentence, and closing
 * at end-of-input announces garbage — then the correction arrives as a second
 * mangled fragment. Padding the extraction input with one unit-separator
 * character keeps end-of-input from ever counting as a boundary inside the
 * announcer; a real tail is delivered by `flush` or by the whitespace of the
 * sentence that follows it. The sentinel is inert in real text (it is not
 * whitespace, not a terminator, not a closer) and is stripped back out of
 * the one degenerate path that can consume it (the whitespace-less runaway
 * cap).
 */
const STREAM_SENTINEL = '\u001F';

/**
 * Extract announcement-ready sentences from a growing tail WITHOUT treating
 * the tail's current end as a completed sentence.
 */
function extractStreamingSentences(tail: string): { sentences: string[]; consumed: number } {
  const { sentences, consumed } = extractCompleteSentences(tail + STREAM_SENTINEL);
  if (consumed <= tail.length) return { sentences, consumed };
  // Only the runaway cap can consume into the sentinel: strip it back out.
  const last = sentences.at(-1);
  if (last?.endsWith(STREAM_SENTINEL)) {
    sentences[sentences.length - 1] = last.slice(0, -1);
  }
  return { sentences, consumed: tail.length };
}

/** Heuristic language tag for one sentence: Arabic-script-dominant text is
    announced as Arabic so the screenreader switches to the right voice
    instead of reading قفصة with an English synthesizer. Latin and undetected
    sentences stay untagged — the page language is the honest fallback for
    French/English code-switching, which letter frequency cannot separate
    reliably. */
function sentenceLang(text: string): string | undefined {
  return firstStrongDirection(text) === 'rtl' ? 'ar' : undefined;
}

export function StreamAnnouncer({
  text,
  interruptSignal,
  flush = false,
  politeness = 'polite',
  label = 'Agent reply',
  className,
  ...props
}: StreamAnnouncerProps) {
  const [sentences, setSentences] = useState<Array<{ id: number; text: string }>>([]);
  /** Characters of the current stream already consumed into sentences. */
  const progressRef = useRef(0);
  /** The consumed characters themselves — the stream-identity witness. A
      stream that restarts from empty, or shares its opening words with the
      previous reply, is still caught the moment it diverges from what was
      actually consumed. */
  const consumedPrefixRef = useRef('');
  /** Text length the flush edge has consumed, so flush fires once per tail. */
  const flushedThroughRef = useRef(0);
  /** Monotonic id source: stable keys are the no-re-announcement contract —
      a remounted span is a node removal plus addition, which screenreaders
      may read as a new announcement. */
  const nextIdRef = useRef(0);
  const prevFlushRef = useRef(flush);
  // Barge-in comparison lives in committed STATE, not a ref: the React
  // adjust-during-render pattern re-runs render when the state updates, and
  // a ref mutated in render leaks into discarded concurrent passes — the
  // retry would no longer see the signal change and the queue would survive
  // the interrupt. State is rewound with the render pass, so the comparison
  // is honest under every scheduling outcome.
  const [lastInterrupt, setLastInterrupt] = useState(interruptSignal);

  if (interruptSignal !== lastInterrupt) {
    setLastInterrupt(interruptSignal);
    progressRef.current = 0;
    consumedPrefixRef.current = '';
    flushedThroughRef.current = 0;
    if (sentences.length) setSentences([]);
  }

  useEffect(() => {
    const current = typeof text === 'string' ? text : '';

    // Stream continuity: the text must still carry everything already
    // consumed. A shrink, a restart, a regeneration or an edit inside the
    // consumed region breaks the witness — tracking resets, and nothing
    // already announced is revoked (those sentences were heard). Streams
    // that begin empty are first-class: continuity is judged at the first
    // divergence, not by an opening-characters fingerprint.
    if (!current.startsWith(consumedPrefixRef.current)) {
      progressRef.current = 0;
      consumedPrefixRef.current = '';
      flushedThroughRef.current = 0;
    }

    const tail = current.slice(progressRef.current);
    const { sentences: complete, consumed } = extractStreamingSentences(tail);

    const additions: string[] = [...complete];
    progressRef.current += consumed;

    // Flush edge: the remainder leaves once, tagged by the stream length it
    // covered — continued growth reopens sentence extraction past it.
    const flushNow = flush && !prevFlushRef.current;
    prevFlushRef.current = flush;
    const remainder = current.slice(progressRef.current).trim();
    if (flushNow && remainder && current.length > flushedThroughRef.current) {
      additions.push(remainder);
      flushedThroughRef.current = current.length;
      progressRef.current = current.length;
    }

    consumedPrefixRef.current = current.slice(0, progressRef.current);

    if (!additions.length) return;
    const stamped = additions.map((sentence) => {
      nextIdRef.current += 1;
      return { id: nextIdRef.current, text: sentence };
    });
    setSentences((existing) => [...existing, ...stamped].slice(-TRAILING_WINDOW));
  }, [text, flush]);

  return (
    <div
      data-slot='stream-announcer'
      // role="alert" implies aria-live="assertive"; role="status" implies
      // "polite". The role follows the politeness contract rather than
      // contradicting it (a status role lying about being assertive).
      role={politeness === 'assertive' ? 'alert' : 'status'}
      aria-live={politeness}
      // Explicit even where it matches the role default: role="alert" implies
      // atomic=true, and ANY atomicity would re-read the whole region on each
      // addition — the exact word-cascade failure this component exists to
      // prevent. Announcements are additions-only, never removals.
      aria-atomic={false}
      aria-relevant='additions'
      aria-label={label}
      className={cn('sr-only', className)}
      {...props}
    >
      {sentences.map((sentence) => {
        const lang = sentenceLang(sentence.text);
        return (
          // dir='auto' per sentence: a Derja sentence and a French sentence in
          // one reply each resolve their own direction for assistive technology.
          // lang='ar' on Arabic-script sentences switches the screenreader to
          // an Arabic voice; untagged sentences inherit the page language —
          // honest for French/English, which heuristics cannot separate.
          // Keys are stable ids — NEVER positional: a key shift remounts spans,
          // and a remounted addition can be read as a new announcement by
          // screenreaders, re-speaking sentences the user already heard.
          <span key={sentence.id} dir='auto' lang={lang}>
            {sentence.text}{' '}
          </span>
        );
      })}
    </div>
  );
}

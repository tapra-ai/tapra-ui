'use client';

import { useEffect, useRef, useState, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { extractCompleteSentences } from '@/lib/voice-core';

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
 *   diffs growth against itself: complete sentences (voice-core's
 *   extractCompleteSentences — punctuation + whitespace boundaries, Arabic and
 *   Latin) leave the buffer exactly once, in order. Incomplete tails wait:
 *   nothing is ever announced half-written.
 * - Announcements are APPEND-ONLY child spans inside one `aria-live="polite"`
 *   region with the default atomicity (false): additions are what polite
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
 *   rewriting history would re-announce them.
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
   * speaks the tail; further growth keeps sentence-extracting normally.
   */
  flush?: boolean;
  /**
   * Live region politeness. Default 'polite' — 'assertive' is available for
   * single-turn alerting surfaces but is the wrong default for conversation:
   * it interrupts whatever the user is doing on every sentence.
   */
  politeness?: 'polite' | 'assertive';
  /** Accessible name of the region. Default "Agent reply". */
  label?: string;
}

/** Sentences kept in the DOM after announcement — a screenreader working
    through its queue must never lose a node it has not reached yet. */
const TRAILING_WINDOW = 8;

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
  /** Text length the flush edge has consumed, so flush fires once per tail. */
  const flushedThroughRef = useRef(0);
  /** Monotonic id source: stable keys are the no-re-announcement contract —
      a remounted span is a node removal plus addition, which screenreaders
      may read as a new announcement. */
  const nextIdRef = useRef(0);
  const prevFlushRef = useRef(flush);
  const prevInterruptRef = useRef(interruptSignal);
  /** Tracking key: the stream's own opening characters. A new stream that
      restarts the text resets progress WITHOUT clearing spoken history. */
  const streamKeyRef = useRef<string | null>(null);

  // Barge-in: the interrupt signal clears pending and unspoken content. Done
  // in render-phase state adjustment? No — the clear is a state update derived
  // from a prop change, which React blesses as the adjust-during-render
  // pattern; doing it in an effect would let one more announcement commit
  // slip through before the clear.
  if (interruptSignal !== prevInterruptRef.current) {
    prevInterruptRef.current = interruptSignal;
    progressRef.current = 0;
    flushedThroughRef.current = 0;
    streamKeyRef.current = null;
    if (sentences.length) setSentences([]);
  }

  useEffect(() => {
    const current = typeof text === 'string' ? text : '';

    // Stream identity: continuous growth keeps the cursor; a text that
    // shrinks or restarts (new reply, edit, regeneration) re-keys. Nothing
    // already announced is revoked — those sentences were heard.
    const key = streamKeyRef.current;
    if (key === null || !current.startsWith(key.slice(0, progressRef.current))) {
      streamKeyRef.current = current.slice(0, 64);
      progressRef.current = 0;
      flushedThroughRef.current = 0;
    }

    const { sentences: complete, consumed } = extractCompleteSentences(
      current.slice(progressRef.current)
    );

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
      role='status'
      aria-live={politeness}
      aria-label={label}
      className={cn('sr-only', className)}
      {...props}
    >
      {sentences.map((sentence) => (
        // dir='auto' per sentence: a Derja sentence and a French sentence in
        // one reply each resolve their own direction for assistive technology.
        // Keys are stable ids — NEVER positional: a key shift remounts spans,
        // and a remounted addition can be read as a new announcement by
        // screenreaders, re-speaking sentences the user already heard.
        <span key={sentence.id} dir='auto'>
          {sentence.text}{' '}
        </span>
      ))}
    </div>
  );
}

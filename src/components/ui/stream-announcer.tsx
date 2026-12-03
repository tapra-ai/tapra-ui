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
 *   and the current reply DIES as an announcement source: extraction latches
 *   terminal, so nothing further commits — not the in-flight sentence, not
 *   the late tokens still arriving on the wire (it does not stop on a dime).
 *   What already committed stays committed: utterances a screenreader has
 *   received cannot be recalled by anyone, and pretending otherwise — by
 *   rewriting what the region announced — would corrupt the retry's
 *   bookkeeping. Only a text restart (the witness break of a new reply) or
 *   authorship that diverges from the dead stream revives extraction — and
 *   a revival re-announces nothing already heard. The announcer never
 *   steals focus for any of this.
 * - `error` is the stream-failure channel, edge-triggered: when it arrives
 *   (or changes to a different message) the error message is announced in
 *   the same ordered queue the sentences use — after everything already
 *   committed, never in front of it — and extraction latches terminal,
 *   exactly like a barge-in: the dead reply's fragment never completes as
 *   noise. A reply that fails before producing a character still owes the
 *   user its ending, so the message announces even then. Restart the text
 *   (the retry) to revive extraction.
 * - Continuity is judged on the CONSUMED prefix — the exact characters the
 *   user has already heard. Growth extends it; a restart re-climbing the
 *   opening waits in silence beneath it (the retry's shared sentences pass
 *   unannounced, because re-speaking them would contradict the announcer's
 *   own history, and speech resumes exactly at the first divergent
 *   character); a rewrite diverging inside it breaks it — tracking resets,
 *   the rewritten opening earns its re-read, and nothing already announced
 *   is revoked. Those sentences WERE heard; the witness never lies about
 *   them in either direction.
 * - `flush` speaks the incomplete remainder once (reply end-of-stream).
 *   Continued growth after a flush keeps extracting sentences normally.
 *   Return the prop to false before the next reply's flush: the edge is
 *   consumed per flip, and a flush left held true across replies carries
 *   no second edge.
 * - The DOM tail is trimmed to a few sentences: screenreaders only read
 *   additions on arrival, so old nodes are dead weight, but trimming must
 *   lag well behind the announcement or a slow screenreader loses text it
 *   has not reached yet — and trimming NEVER touches the batch committing
 *   right now, so even a burst of sentences larger than the trailing window
 *   mounts every utterance at least once.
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
   * (counter, timestamp, object identity). The current reply dies as an
   * announcement source — everything pending goes unspoken, and late tokens
   * of the dead stream announce nothing. Only new text (a restart) revives
   * extraction.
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
   * Stream-failure announcement, edge-triggered on the string's identity:
   * pass the failure message when the stream dies. The pending tail is
   * consumed silently and the message announces in its place — the user
   * hears why the reply stopped instead of silence. The failure is terminal
   * for the stream's continuity: restart the text (the retry) to revive
   * extraction, and clear the error back to null for the next failure to
   * be a fresh edge.
   */
  error?: string | null;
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
  error = null,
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
  /** The error string last announced — its identity IS the edge. */
  const prevErrorRef = useRef<string | null>(error);
  /** Terminal latch: a barge-in or a stream error kills the current
      continuity — the dead reply's late growth is zombie content and
      announces nothing. Released ONLY by new authorship (see the release
      rule in the effect), never by growth of the stream that was declared
      dead. `terminalTextRef` is the dead stream's text at the moment it
      died — the reference zombie growth can never escape. */
  const terminalRef = useRef(false);
  const terminalTextRef = useRef('');
  /** Identity of the interrupt signal as of the last committed pass. Refs
      compared inside the effect are honest under concurrency: the effect
      only runs for committed renders, where a render-time mutation could
      leak out of a discarded concurrent pass. */
  const lastInterruptRef = useRef(interruptSignal);
  /** The text as of the previous committed pass — the barge-in oracle. An
      interrupt must kill only what belongs to the stream that WAS streaming:
      text that still carries the pre-interrupt text as a prefix is the dead
      reply lingering on the wire; text that diverges from it is a new reply
      the parent committed in the same pass, and killing THAT would silence
      a live stream at birth. */
  const lastTextRef = useRef('');

  useEffect(() => {
    const current = typeof text === 'string' ? text : '';

    // Stream continuity FIRST, ahead of the terminal channels. The witness
    // is the exact prefix of the stream already consumed into utterances —
    // the truth of what the user has been told. Three relationships, three
    // outcomes:
    //
    // - EXTEND: the text still carries the whole witness — normal growth,
    //   extraction continues from where consumption stopped.
    // - CLIMB: the text is itself a prefix of the witness — a retry
    //   re-streaming the opening, or a truncation rewriting its tail. The
    //   stream is re-climbing ground the user already heard, so extraction
    //   waits in silence: nothing re-announces, and speech resumes exactly
    //   where the witness ends. This is what makes shared-opening retries
    //   honest — the announcer never contradicts its own history.
    // - BREAK: the texts diverge inside the witness — an edit, a rewrite, a
    //   regeneration that changed heard content. The witness is now a lie
    //   about what this text carries, so tracking resets to zero. Nothing
    //   already announced is revoked: those sentences WERE heard, and the
    //   rewritten opening deserves its re-read.
    const witness = consumedPrefixRef.current;
    const extendsWitness = current.startsWith(witness);
    const climbsWitness = !extendsWitness && witness.startsWith(current);
    if (!extendsWitness && !climbsWitness) {
      progressRef.current = 0;
      consumedPrefixRef.current = '';
      flushedThroughRef.current = 0;
      terminalRef.current = false;
    }

    // Terminal release: the latch remembers the dead stream's text exactly
    // as it stood when the stream died. Zombie growth only ever EXTENDS
    // that text — so any text failing to carry it as a prefix is new
    // authorship: a restarted retry, a diverging regeneration, the next
    // reply. Extraction revives here, and the continuity rules above
    // decide how much of it is new speech.
    if (
      terminalRef.current &&
      terminalTextRef.current.length > 0 &&
      !current.startsWith(terminalTextRef.current)
    ) {
      terminalRef.current = false;
    }

    // Barge-in: extraction latches terminal and the pass ends. Nothing is
    // consumed, nothing is rewound — the latch alone is what silences the
    // dead stream, because rewinding the witness corrupts the one thing a
    // revival must know: exactly how much of this text the user already
    // heard. The kill is scoped by the pre-interrupt text: text still
    // carrying it as a prefix IS the dying stream (its late tokens stay
    // parked), but text diverging from it — a wholesale replacement
    // committed in the same pass — is a live reply at birth and latching
    // it would silence it wholesale. Empty text has nothing to kill either
    // way. The DOM is never cleared: utterances already committed are the
    // truth of what the user was given, and a screenreader that already
    // dequeued them cannot be contradicted by removals it was told to
    // ignore (aria-relevant="additions").
    if (interruptSignal !== lastInterruptRef.current) {
      lastInterruptRef.current = interruptSignal;
      const sameStream = current.startsWith(lastTextRef.current);
      const kills = sameStream && current.length > 0;
      if (kills) {
        terminalRef.current = true;
        terminalTextRef.current = current;
      }
      lastTextRef.current = current;
      if (kills) return;
    } else {
      lastTextRef.current = current;
    }

    const additions: string[] = [];
    const tail = current.slice(progressRef.current);

    // Sentence extraction, parked while the stream is terminal: the dead
    // reply's continued growth is not speech. `streaming: true` is the
    // load-bearing mode — end-of-input NEVER closes a sentence in a live
    // stream (a pause after "…at 3." is mid-token, not a boundary), so
    // sentences leave only behind real whitespace and the tail waits for
    // growth or flush.
    if (!terminalRef.current) {
      const { sentences: complete, consumed } = extractCompleteSentences(tail, {
        streaming: true
      });
      additions.push(...complete);
      progressRef.current += consumed;
    }

    // Error edge: the message speaks inside the same ordered queue, so it
    // lands after everything already committed, never in front of it — and
    // the latch makes it the dead stream's final word. Announced even when
    // the tail is empty: a reply that fails before producing a character
    // still owes the user its ending. The mid-flight fragment never
    // completes afterward: parked extraction is silence, not noise.
    const errorNow = typeof error === 'string' && error.length > 0 ? error : null;
    if (errorNow && errorNow !== prevErrorRef.current) {
      additions.push(errorNow);
      if (current.length > 0) {
        terminalRef.current = true;
        terminalTextRef.current = current;
      }
    }
    prevErrorRef.current = errorNow;

    // Flush edge: the remainder leaves once, tagged by the stream length it
    // covered — continued growth reopens sentence extraction past it. The
    // edge bookkeeping runs unconditionally (a flush consumed during a
    // terminal stretch stays consumed — its edge belonged to the dead
    // stream's lifecycle), but the announcement itself respects the latch:
    // a dead reply's remainder is not speech, whichever channel asks for
    // it.
    const flushNow = flush && !prevFlushRef.current;
    prevFlushRef.current = flush;
    const remainder = terminalRef.current ? '' : current.slice(progressRef.current).trim();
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
    setSentences((existing) => {
      // The trim window lags the announcement — but it must NEVER swallow
      // the batch committing right now: a burst larger than the window (ten
      // sentences delivered in one write) still mounts every utterance at
      // least once, because a node that never mounted is an announcement
      // no screenreader can ever make. Excess history trims on the next
      // commit instead.
      const kept = Math.max(TRAILING_WINDOW, stamped.length);
      return [...existing, ...stamped].slice(-kept);
    });
  }, [text, flush, error, interruptSignal]);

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

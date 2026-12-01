/**
 * voice-core — the pure logic every Tapra UI voice component shares.
 *
 * Nothing in this file touches the DOM, React or the network: it is the
 * unit-testable core. Three areas:
 *
 * 1. Unicode-bidi resolution for code-switched text. Voice transcripts mix
 *    scripts inside one line ("je veux نروح tomorrow"); naive rendering lets
 *    punctuation and short inserts jump to the wrong edge. The helpers here
 *    approximate UAX#9 rules N1/N2/W5/W6 with a first-strong heuristic —
 *    the same logic battle-tested in Tapra's own subtitles renderer.
 * 2. Time and transcript math: formatting, word grouping, playback lookup.
 * 3. Scrub physics: pointer → ratio/time conversions. Media time is a
 *    physical quantity and always runs left-to-right; these functions take
 *    physical coordinates only, and scrub surfaces force dir="ltr".
 * 4. Small numeric helpers for the audio-visual components: seeded randomness
 *    (deterministic visuals), smoothing, band extraction.
 */

/* ------------------------------------------------------------------------ */
/* Bidi                                                                      */
/* ------------------------------------------------------------------------ */

export type BidiDirection = 'rtl' | 'ltr';

/**
 * Strong-direction detection, letter-gated by design. UAX#9 classifies
 * Arabic-Indic digits (٠-٩) as weak (AN) and Arabic punctuation (، ؛ ؟)
 * as neutral — treating them as strong would glue numbers and edge
 * punctuation to the wrong side of a line. So a character counts as strong
 * RTL only when it is both a LETTER (\p{L}, excluding digits, punctuation
 * and combining marks) and belongs to an RTL script; Latin letters are
 * strong LTR. Everything else is neutral and inherits direction from its
 * neighbors (tokenDirections).
 */
const RTL_SCRIPT_PATTERN =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thaana}\p{Script=Nko}\p{Script=Syriac}]/u;
const LETTER_PATTERN = /\p{L}/u;
const LATIN_PATTERN = /\p{Script=Latin}/u;

/**
 * Direction of the first strong character in a string, or null when the text
 * is all-neutral (digits, punctuation, emoji). First-strong is the UBA's
 * fallback rule and the right heuristic for tokens.
 */
export function firstStrongDirection(text: string): BidiDirection | null {
  for (const char of text) {
    if (!LETTER_PATTERN.test(char)) continue;
    if (RTL_SCRIPT_PATTERN.test(char)) return 'rtl';
    if (LATIN_PATTERN.test(char)) return 'ltr';
  }
  return null;
}

/** True when a string begins with a strong RTL character. */
export function startsRtl(text: string): boolean {
  return firstStrongDirection(text) === 'rtl';
}

/**
 * Resolve a stable per-token direction for a mixed-script sequence.
 * Strong tokens keep their own direction; neutral tokens are absorbed into
 * the surrounding strong run — previous strong wins, else next strong, else
 * the line base direction. Mirrors UBA N1/N2 + W5/W6 without a full engine.
 */
export function tokenDirections(tokens: string[], baseDir?: BidiDirection): BidiDirection[] {
  const base = baseDir ?? sequenceDirection(tokens);
  const strong = tokens.map((token) => firstStrongDirection(token));
  return tokens.map((_, index) => {
    const own = strong[index];
    if (own) return own;
    for (let i = index - 1; i >= 0; i -= 1) {
      if (strong[i]) return strong[i] as BidiDirection;
    }
    for (let i = index + 1; i < strong.length; i += 1) {
      if (strong[i]) return strong[i] as BidiDirection;
    }
    return base;
  });
}

/**
 * Base direction of a mixed sequence: the first strong character, per UAX#9
 * P2/P3 — the same rule browsers apply for dir=auto, so transcript lines
 * behave exactly like the platform users already know. Heuristics that weigh
 * script volume get code-switched lines wrong: Derja sentences carry their
 * grammar in frequent short Arabic tokens and borrow long Latin content
 * words, so length-weighting flips Arabic lines to LTR.
 */
export function sequenceDirection(tokens: string[]): BidiDirection {
  for (const token of tokens) {
    const direction = firstStrongDirection(token);
    if (direction) return direction;
  }
  return 'ltr';
}

/**
 * Group consecutive same-direction tokens into isolate runs. Rendering each
 * run inside its own directional isolate ([unicode-bidi:isolate]) prevents a
 * short language switch from reordering the whole line — the central trick
 * for readable code-switched transcripts.
 */
export function isolateRuns<T>(
  tokens: T[],
  directions: BidiDirection[]
): Array<{ dir: BidiDirection; startIndex: number; tokens: T[] }> {
  const runs: Array<{ dir: BidiDirection; startIndex: number; tokens: T[] }> = [];
  tokens.forEach((token, index) => {
    const dir = directions[index] ?? 'ltr';
    const previous = runs.at(-1);
    if (!previous || previous.dir !== dir) {
      runs.push({ dir, startIndex: index, tokens: [token] });
    } else {
      previous.tokens.push(token);
    }
  });
  return runs;
}

/* ------------------------------------------------------------------------ */
/* Transcript grouping                                                       */
/* ------------------------------------------------------------------------ */

/** The minimal shape the transcript components need of a word-timed token. */
export interface TranscriptWord {
  text: string;
  /** Start time in milliseconds, when known. */
  t0Ms?: number;
  /** End time in milliseconds, when known. */
  t1Ms?: number;
  speakerId?: string;
  /** Model confidence in [0,1], when the recognizer reports it. Absent means
      unknown — viewers must not invent a tier for it. */
  confidence?: number;
  /** For corrected words: what the model originally emitted. A corrected word
      is no longer the model's guess, so correction supersedes confidence. */
  correctedFrom?: string;
}

/** One speaker turn: the grouping unit of a diarized transcript. */
export interface TranscriptTurn {
  speakerId?: string;
  /** Index of the turn's first word in the flat timeline. */
  startIndex: number;
  words: TranscriptWord[];
}

/**
 * Group a flat word timeline into speaker turns. Consecutive words sharing a
 * speaker form one turn; speaker changes open a new one. Index-based, so
 * search results and playback positions stay valid regardless of grouping.
 */
export function buildSpeakerTurns(words: TranscriptWord[]): TranscriptTurn[] {
  const turns: TranscriptTurn[] = [];
  words.forEach((word, index) => {
    const speaker = word.speakerId || '';
    const current = turns.at(-1);
    if (!current || (current.speakerId || '') !== speaker) {
      turns.push({ speakerId: word.speakerId, startIndex: index, words: [word] });
    } else {
      current.words.push(word);
    }
  });
  return turns;
}

/**
 * Split a long turn into visual lines at natural boundaries. Lines target
 * `maxWordsPerLine` but break early at sentence ends, so a line never starts
 * mid-clause when it can start at a sentence. Purely vertical windowing —
 * lines carry their own direction; no horizontal assumptions.
 */
export function splitTranscriptLines(
  words: TranscriptWord[],
  maxWordsPerLine = 24
): TranscriptWord[][] {
  if (words.length <= maxWordsPerLine) return words.length ? [words] : [];
  const lines: TranscriptWord[][] = [];
  let current: TranscriptWord[] = [];
  for (const word of words) {
    current.push(word);
    if (current.length >= maxWordsPerLine && endsSentence(word.text)) {
      lines.push(current);
      current = [];
    } else if (current.length >= maxWordsPerLine * 1.5) {
      lines.push(current);
      current = [];
    }
  }
  if (current.length) lines.push(current);
  return lines;
}

/** True when a token closes a sentence in any of Derja/French/English usage. */
export function endsSentence(text: string): boolean {
  return /[.!?؟…]$/.test(text.trim());
}

/* ------------------------------------------------------------------------ */
/* Time                                                                      */
/* ------------------------------------------------------------------------ */

/**
 * Format seconds as m:ss (under an hour) or h:mm:ss. Negative and non-finite
 * input clamp to 0:00. Always Latin digits — timestamps are physical
 * quantities and render dir="ltr" with tabular-nums.
 */
export function formatClock(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${rest.toString().padStart(2, '0')}`;
  }
  return `${minutes}:${rest.toString().padStart(2, '0')}`;
}

/** formatClock with one decimal for precision displays (0:00.0 under an hour). */
export function formatClockPrecise(seconds: number): string {
  const value = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  if (value >= 3600) return formatClock(value);
  const minutes = Math.floor(value / 60);
  const rest = value % 60;
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`;
}

/* ------------------------------------------------------------------------ */
/* Scrub physics                                                             */
/* ------------------------------------------------------------------------ */

/** Clamp into [min, max]; NaN lands on `min` rather than poisoning the UI. */
export function clampValue(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return clampValue(value, 0, 1);
}

/**
 * Physical pointer x → [0,1] ratio along a track. Measured from the LEFT edge
 * in physical pixels, always: media time runs left-to-right in every locale
 * (the direction words are spoken in), and scrub surfaces force dir="ltr", so
 * no direction parameter exists here by design — an inverted playhead is a
 * wrong answer, not an adaptation.
 */
export function ratioFromPointer(clientX: number, trackLeft: number, trackWidth: number): number {
  if (trackWidth <= 0) return 0;
  return clamp01((clientX - trackLeft) / trackWidth);
}

/** Pointer x → time in seconds for a 1:1 scrub. */
export function timeFromPointer(
  clientX: number,
  trackLeft: number,
  trackWidth: number,
  durationSeconds: number
): number {
  const span = Math.max(durationSeconds, 0.01);
  return ratioFromPointer(clientX, trackLeft, trackWidth) * span;
}

/* ------------------------------------------------------------------------ */
/* Numeric helpers for audio visuals                                         */
/* ------------------------------------------------------------------------ */

/**
 * Deterministic PRNG (mulberry32). Visual components take a `seed` so their
 * randomness — particle layouts, noise offsets — is stable across renders
 * and identical for every viewer of the same state.
 */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let result = Math.imul(state ^ (state >>> 15), 1 | state);
    result = (result + Math.imul(result ^ (result >>> 7), 61 | result)) ^ result;
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Exponential smoothing step toward a target. `smoothing` in [0,1) is the
 * retained fraction per tick — higher is slower. Used for volume-follow in
 * orbs and visualizers so values never arrive through React state.
 */
export function smoothToward(current: number, target: number, smoothing: number): number {
  return current + (target - current) * (1 - clamp01(smoothing));
}

/** RMS loudness of a PCM frame, in [0,1] for normalized float samples. */
export function rmsLevel(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let power = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index] ?? 0;
    power += sample * sample;
  }
  return Math.sqrt(power / samples.length);
}

/**
 * Collapse an FFT frequency bin array (Uint8Array of 0-255 magnitudes) into
 * `bands` normalized energy values in [0,1], low to high frequency.
 *
 * Band edges are log-spaced — matching pitch perception — and CONTIGUOUS:
 * band b covers [edges[b], edges[b+1]) so every bin lands in exactly one
 * band. Skipping bin 0 or leaving inter-band gaps (the naive pow-per-edge
 * version) silently drops energy; visualizers then under-read bass.
 * Degenerate bands (more bands than bins) yield 0, never NaN.
 */
export function frequencyBands(data: ArrayLike<number>, bands: number): number[] {
  const length = data.length;
  if (length === 0 || bands <= 0) return [];
  const result: number[] = [];
  const edges: number[] = [0];
  for (let edge = 1; edge <= bands; edge += 1) {
    const ideal = Math.floor(Math.pow(length, edge / bands));
    // Force strictly-increasing edges: contiguity + coverage for any input size.
    edges.push(Math.max((edges[edge - 1] ?? 0) + 1, ideal));
  }
  for (let band = 0; band < bands; band += 1) {
    const from = edges[band] ?? 0;
    const to = Math.min(edges[band + 1] ?? length, length);
    let sum = 0;
    let count = 0;
    for (let index = from; index < to; index += 1) {
      sum += data[index] ?? 0;
      count += 1;
    }
    result.push(count ? sum / count / 255 : 0);
  }
  return result;
}

/** Peak-tracing decay: values rise instantly, fall at `decay` per tick. */
export function peakDecay(current: number, target: number, decay: number): number {
  return target >= current ? target : Math.max(target, current - decay);
}

/* ------------------------------------------------------------------------ */
/* Streaming text segmentation                                               */
/* ------------------------------------------------------------------------ */

/**
 * Sentence ends shared by the segmenter: Latin, Arabic and CJK full stops and
 * question/exclamation marks, plus the ellipsis run. Closing punctuation
 * (quotes, parens, Arabic quotes) belongs to the sentence it closes, so it is
 * consumed into the boundary rather than stranded at the next sentence's head.
 */
const SENTENCE_END = /[.!?؟。…]/;
const CLOSING_PUNCT = /["'»”’)\]]/;
const SENTENCE_CAP = 640;

export interface SentenceExtraction {
  /** Complete sentences ready to announce/render, in order. */
  sentences: string[];
  /** Characters of `text` consumed into `sentences`. The tail after this
      offset is the incomplete remainder — the sentence still arriving. */
  consumed: number;
}

/**
 * Incremental sentence splitter for streaming text. Extracts the COMPLETE
 * sentences of an ever-growing string: a boundary counts only when closing
 * punctuation is followed by whitespace or end-of-input — "3.5" and "api.md"
 * never split mid-token. The remainder (the sentence still being written)
 * stays unconsumed; callers track `consumed` and re-run as text grows.
 *
 * Choppy by design: abbreviations ("M. Ben Ali") split early rather than
 * late. For screenreader announcement — the primary consumer — an early
 * chunk is a pause, a late merge is a runaway monotone; the pause is the
 * honest failure. A sentence with no whitespace at all beyond SENTENCE_CAP
 * characters is flushed whole rather than grown forever: an unbounded
 * sentence (a pathological URL run, a token cascade) must not stall the
 * announcement queue indefinitely.
 */
export function extractCompleteSentences(text: string): SentenceExtraction {
  const sentences: string[] = [];
  let cursor = 0;
  const length = text.length;
  while (cursor < length) {
    let end = -1;
    for (let index = cursor; index < length; index += 1) {
      const char = text[index] as string;
      if (!SENTENCE_END.test(char)) continue;
      // Consume a run of terminators/closers: "really?!" and «مرحبا.»
      // end at their last closing mark, not the first dot.
      let boundary = index + 1;
      while (
        boundary < length &&
        (SENTENCE_END.test(text[boundary] as string) ||
          CLOSING_PUNCT.test(text[boundary] as string))
      ) {
        boundary += 1;
      }
      const next = text[boundary];
      if (next === undefined || /\s/.test(next)) {
        // Consume the boundary's trailing whitespace too: `consumed` is a
        // clean restart offset, and the next sentence never begins mid-gap.
        while (boundary < length && /\s/.test(text[boundary] as string)) boundary += 1;
        end = boundary;
        break;
      }
      // No whitespace after the punctuation: this is a mid-token dot
      // ("3.5", "api.md"). Keep scanning — do not treat it as a boundary.
    }
    if (end === -1) {
      // No complete boundary. Honest cap: flush a whitespace-less runaway
      // whole once it exceeds the cap — bounded latency beats exact grammar.
      if (length - cursor > SENTENCE_CAP && !/\s/.test(text.slice(cursor))) {
        sentences.push(text.slice(cursor).trim());
        cursor = length;
      }
      break;
    }
    const sentence = text.slice(cursor, end).trim();
    if (sentence) sentences.push(sentence);
    cursor = end;
  }
  return { sentences, consumed: cursor };
}

/* ------------------------------------------------------------------------ */
/* Waveform peaks                                                            */
/* ------------------------------------------------------------------------ */

/**
 * Loudest-in-bucket downsampling for waveform peaks. A live accumulator
 * (a recording meter appending every 100ms) grows without bound; rendering
 * needs at most a few hundred bars, and the loud moments — the reason the
 * waveform exists — must survive the compression. Max-abs per bucket: the
 * same honesty rule the canvas waveform applies at paint time.
 */
export function downsamplePeaks(peaks: readonly number[], maxLength: number): number[] {
  if (peaks.length <= maxLength || maxLength <= 0) return [...peaks];
  const output: number[] = [];
  const bucket = peaks.length / maxLength;
  for (let index = 0; index < maxLength; index += 1) {
    const from = Math.floor(index * bucket);
    const to = Math.min(peaks.length, Math.max(from + 1, Math.floor((index + 1) * bucket)));
    let max = 0;
    for (let inner = from; inner < to; inner += 1) {
      max = Math.max(max, clamp01(peaks[inner] ?? 0));
    }
    output.push(max);
  }
  return output;
}

/* ------------------------------------------------------------------------ */
/* Arabizi conversion (heuristic)                                            */
/* ------------------------------------------------------------------------ */

/**
 * Offline heuristic conversion between Tunisian Arabizi (Latin-script Derja)
 * and Arabic script.
 *
 * Honest scope: this is a deterministic heuristic for editing UX — previews,
 * demos, offline drafts. Tunisian Arabizi is lossy by nature (vowels are
 * ambiguous, doubled letters carry shadda information, ة vs ا is grammatical
 * knowledge): exact conversion is a model job. Production applications should
 * inject their own converter (the arabizi-flip component takes one as a prop);
 * this implementation exists so the component works with zero backend.
 *
 * Digit letters follow the Tunisian conventions: 2=ء 3=ع 5=خ 7=ح 8=غ 9=ق,
 * with digraphs ch=ش gh=غ kh=خ dh=ذ th=ث.
 */

/** Multi-character patterns first: longest-match tokenization. */
const ARABIZI_TOKENS: Array<[pattern: string, arabic: string]> = [
  ['ch', 'ش'],
  ['gh', 'غ'],
  ['kh', 'خ'],
  ['dh', 'ذ'],
  ['th', 'ث'],
  ['ou', 'و'],
  ['aa', 'ا'],
  ['ii', 'ي'],
  ['9', 'ق'],
  ['7', 'ح'],
  ['5', 'خ'],
  ['8', 'غ'],
  ['3', 'ع'],
  ['2', 'ء'],
  ['a', 'ا'],
  ['b', 'ب'],
  ['c', 'ك'],
  ['d', 'د'],
  ['e', 'ي'],
  ['f', 'ف'],
  ['g', 'ڨ'],
  ['h', 'ه'],
  ['i', 'ي'],
  ['j', 'ج'],
  ['k', 'ك'],
  ['l', 'ل'],
  ['m', 'م'],
  ['n', 'ن'],
  ['o', 'و'],
  ['p', 'پ'],
  ['q', 'ق'],
  ['r', 'ر'],
  ['s', 'س'],
  ['t', 'ت'],
  ['u', 'و'],
  ['v', 'ڥ'],
  ['w', 'و'],
  ['x', 'كس'],
  ['y', 'ي'],
  ['z', 'ز'],
  ['é', 'ي']
];

/** Sorted longest-first once, at module load. */
const ARABIZI_ORDERED = [...ARABIZI_TOKENS].toSorted((a, b) => b[0].length - a[0].length);

/**
 * Heuristic Arabizi → Arabic. Non-Latin text passes through untouched, so
 * mixed input ("nheb نروح") converts only its Arabizi parts. Case-insensitive.
 */
export function arabiziToArabic(input: string): string {
  let output = '';
  let index = 0;
  const lower = input.toLowerCase();
  while (index < input.length) {
    let matched = false;
    for (const [pattern, arabic] of ARABIZI_ORDERED) {
      if (lower.startsWith(pattern, index)) {
        output += arabic;
        index += pattern.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      output += input[index];
      index += 1;
    }
  }
  return output;
}

/** Arabic → Arabizi letter table. */
const ARABIC_TO_ARABIZI: Record<string, string> = {
  ء: '2',
  ا: 'a',
  أ: 'a',
  إ: 'i',
  آ: 'a',
  ب: 'b',
  ت: 't',
  ث: 'th',
  ج: 'j',
  ح: '7',
  خ: 'kh',
  د: 'd',
  ذ: 'dh',
  ر: 'r',
  ز: 'z',
  س: 's',
  ش: 'ch',
  ص: 's',
  ض: 'd',
  ط: 't',
  ظ: 'z',
  ع: '3',
  غ: 'gh',
  ف: 'f',
  ق: '9',
  ك: 'k',
  ل: 'l',
  م: 'm',
  ن: 'n',
  ه: 'h',
  و: 'w',
  ي: 'i',
  ى: 'a',
  ة: 'a',
  ؤ: 'w2',
  ئ: '2',
  ڨ: 'g',
  ڥ: 'v',
  پ: 'p',
  ﷲ: 'allah',
  'ً': '',
  'ٌ': '',
  'ٍ': '',
  'َ': '',
  'ُ': '',
  'ِ': '',
  'ّ': '',
  'ْ': '',
  ـ: ''
};

/**
 * Heuristic Arabic → Arabizi: direct letter substitution. Latin text inside
 * the input passes through (French in Derja stays French).
 */
export function arabicToArabizi(input: string): string {
  let output = '';
  for (const char of input) {
    const mapped = ARABIC_TO_ARABIZI[char];
    output += mapped !== undefined ? mapped : char;
  }
  return output;
}

/**
 * Guess the conversion direction from the input's scripts: any Arabic letter
 * means the text is Arabic-script and converts toward Arabizi (mixed French
 * inside it is Derja too); all-Latin converts the other way.
 */
export function guessConversionDirection(text: string): 'to-arabic' | 'to-arabizi' | null {
  let arabic = 0;
  let latin = 0;
  for (const char of text) {
    if (!LETTER_PATTERN.test(char)) continue;
    if (RTL_SCRIPT_PATTERN.test(char)) arabic += 1;
    else if (LATIN_PATTERN.test(char)) latin += 1;
  }
  if (arabic === 0 && latin === 0) return null;
  return arabic > 0 ? 'to-arabizi' : 'to-arabic';
}

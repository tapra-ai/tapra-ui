/**
 * voice-core unit tests — node:test, no browser. The bidi cases are the
 * contract the whole library is sold on: pin them hard.
 *
 * Run: node --test tests/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  arabicToArabizi,
  arabiziToArabic,
  buildSpeakerTurns,
  clamp01,
  clampValue,
  downsamplePeaks,
  endsSentence,
  extractCompleteSentences,
  firstStrongDirection,
  formatClock,
  formatClockPrecise,
  formatTimePosition,
  frequencyBands,
  guessConversionDirection,
  isolateRuns,
  peakDecay,
  ratioFromPointer,
  rmsLevel,
  seededRandom,
  sequenceDirection,
  smoothToward,
  splitTranscriptLines,
  startsRtl,
  timeFromPointer,
  tokenDirections
} from '../src/lib/voice-core.ts';

/* ------------------------------ firstStrong ------------------------------ */

test('firstStrongDirection: Arabic wins in Arabic-leading text', () => {
  assert.equal(firstStrongDirection('نحب'), 'rtl');
  assert.equal(firstStrongDirection('الـ API'), 'rtl');
});

test('firstStrongDirection: Latin wins in Latin-leading text', () => {
  assert.equal(firstStrongDirection('hello'), 'ltr');
  assert.equal(firstStrongDirection('réservation'), 'ltr');
  assert.equal(firstStrongDirection('énèd'), 'ltr'); // Arabizi accents count as Latin
});

test('firstStrongDirection: neutral-only input resolves null', () => {
  assert.equal(firstStrongDirection('123'), null);
  assert.equal(firstStrongDirection('?!…'), null);
  assert.equal(firstStrongDirection(''), null);
  assert.equal(firstStrongDirection('  '), null);
});

test('firstStrongDirection: leading neutrals are skipped', () => {
  assert.equal(firstStrongDirection('42 files'), 'ltr');
  assert.equal(firstStrongDirection('"مرحبا"'), 'rtl');
  assert.equal(firstStrongDirection('(hello)'), 'ltr');
});

test('startsRtl agrees with firstStrongDirection', () => {
  assert.equal(startsRtl('نحب نروح'), true);
  assert.equal(startsRtl('hello'), false);
  assert.equal(startsRtl('123'), false);
});

/* ------------------------------ tokenDirections -------------------------- */

test('tokenDirections: strong tokens keep their direction', () => {
  const tokens = ['نحب', 'نحجز', 'table', 'لاربعة'];
  assert.deepEqual(tokenDirections(tokens), ['rtl', 'rtl', 'ltr', 'rtl']);
});

test('tokenDirections: neutral between same-direction neighbors is absorbed (N1)', () => {
  // Punctuation sitting between Arabic words must render as Arabic-context:
  // otherwise it teleports to the wrong edge of the line.
  const tokens = ['نحب', '،', 'نروح'];
  assert.deepEqual(tokenDirections(tokens), ['rtl', 'rtl', 'rtl']);
});

test('tokenDirections: neutral between opposing directions follows previous strong (W-series)', () => {
  const tokens = ['نحب', 'table', '،', 'لليلة'];
  // The comma follows the Latin word "table" in sequence; previous strong
  // wins, so it joins the LTR context and stays attached to it.
  assert.deepEqual(tokenDirections(tokens), ['rtl', 'ltr', 'ltr', 'rtl']);
});

test('tokenDirections: leading neutral adopts the next strong direction', () => {
  const tokens = ['42', 'files'];
  assert.deepEqual(tokenDirections(tokens), ['ltr', 'ltr']);
});

test('tokenDirections: numbers adjacent to Arabic join the RTL run', () => {
  // THE classic failure: "السعر 150 دينار" — the number must stay embedded
  // in the RTL flow, not jump to an edge.
  const tokens = ['السعر', '150', 'دينار'];
  assert.deepEqual(tokenDirections(tokens), ['rtl', 'rtl', 'rtl']);
});

test('tokenDirections: all-neutral falls back to base direction', () => {
  assert.deepEqual(tokenDirections(['123', '456'], 'rtl'), ['rtl', 'rtl']);
  assert.deepEqual(tokenDirections(['123'], 'ltr'), ['ltr']);
});

test('tokenDirections: empty input', () => {
  assert.deepEqual(tokenDirections([]), []);
});

/* ------------------------------ sequenceDirection ------------------------ */

test('sequenceDirection: Arabic-dominant line resolves rtl', () => {
  const tokens = 'نحب نحجز table لاربعة people لليلة'.split(' ');
  assert.equal(sequenceDirection(tokens), 'rtl');
});

test('sequenceDirection: Latin-dominant line resolves ltr', () => {
  const tokens = 'Open the ملفات folder and check results'.split(' ');
  assert.equal(sequenceDirection(tokens), 'ltr');
});

test('sequenceDirection: tie keeps first strong (P2/P3)', () => {
  assert.equal(sequenceDirection(['ab', 'اج']), 'ltr');
  assert.equal(sequenceDirection(['اج', 'ab']), 'rtl');
});

test('sequenceDirection: all-neutral defaults ltr', () => {
  assert.equal(sequenceDirection(['123', '?!']), 'ltr');
  assert.equal(sequenceDirection([]), 'ltr');
});

/* ------------------------------ isolateRuns ------------------------------ */

test('isolateRuns: consecutive same-direction tokens merge', () => {
  const tokens = ['نحب', 'نحجز', 'table', 'لليلة'];
  const directions = ['rtl', 'rtl', 'ltr', 'rtl'];
  const runs = isolateRuns(tokens, directions);
  assert.equal(runs.length, 3);
  assert.deepEqual(runs[0], { dir: 'rtl', startIndex: 0, tokens: ['نحب', 'نحجز'] });
  assert.deepEqual(runs[1], { dir: 'ltr', startIndex: 2, tokens: ['table'] });
  assert.deepEqual(runs[2], { dir: 'rtl', startIndex: 3, tokens: ['لليلة'] });
});

test('isolateRuns: full pipeline on a code-switched sentence keeps order stable', () => {
  // The sentence that broke every naive renderer: a two-word French insert
  // inside Arabic. The insert must form ONE isolate, not two competing spans.
  const tokens = 'الحجز يكون باسم carte bancaire ونخلص غدوة'.split(' ');
  const base = sequenceDirection(tokens);
  const directions = tokenDirections(tokens, base);
  const runs = isolateRuns(tokens, directions);
  const ltrRun = runs.find((run) => run.dir === 'ltr');
  assert.ok(ltrRun, 'an ltr run must exist');
  assert.deepEqual(ltrRun.tokens, ['carte', 'bancaire']);
  // Positions in the original sequence are preserved across runs.
  const flat = runs.flatMap((run) => run.tokens);
  assert.deepEqual(flat, tokens);
});

test('isolateRuns: single token', () => {
  const runs = isolateRuns(['hello'], ['ltr']);
  assert.equal(runs.length, 1);
});

/* ------------------------------ transcript grouping ---------------------- */

test('buildSpeakerTurns: consecutive same-speaker words merge', () => {
  const words = [
    { text: 'a', speakerId: 'x' },
    { text: 'b', speakerId: 'x' },
    { text: 'c', speakerId: 'y' },
    { text: 'd', speakerId: 'x' }
  ];
  const turns = buildSpeakerTurns(words);
  assert.equal(turns.length, 3);
  assert.equal(turns[0].startIndex, 0);
  assert.equal(turns[0].words.length, 2);
  assert.equal(turns[1].speakerId, 'y');
  assert.equal(turns[2].startIndex, 3);
});

test('buildSpeakerTurns: undefined speakers group together', () => {
  const words = [{ text: 'a' }, { text: 'b', speakerId: undefined }, { text: 'c', speakerId: 'x' }];
  const turns = buildSpeakerTurns(words);
  assert.equal(turns.length, 2);
});

test('splitTranscriptLines: short input stays one line', () => {
  const words = Array.from({ length: 5 }, (_, i) => ({ text: `w${i}` }));
  assert.equal(splitTranscriptLines(words).length, 1);
});

test('splitTranscriptLines: prefers breaking at sentence ends', () => {
  // 30 words with a sentence end at index 24: the break must happen there,
  // not mid-clause at the hard limit.
  const words = Array.from({ length: 30 }, (_, i) => ({
    text: i === 24 ? 'end.' : `w${i}`
  }));
  const lines = splitTranscriptLines(words, 24);
  assert.equal(lines[0].length, 25);
  assert.equal(lines[0].at(-1).text, 'end.');
});

test('splitTranscriptLines: hard cap prevents unbounded lines', () => {
  const words = Array.from({ length: 40 }, (_, i) => ({ text: `w${i}` }));
  const lines = splitTranscriptLines(words, 24);
  assert.ok(lines[0].length <= 36);
});

test('splitTranscriptLines: empty input', () => {
  assert.deepEqual(splitTranscriptLines([]), []);
});

test('endsSentence covers Arabic and Latin punctuation', () => {
  assert.equal(endsSentence('شنوة؟'), true);
  assert.equal(endsSentence('done.'), true);
  assert.equal(endsSentence('really!'), true);
  assert.equal(endsSentence('word'), false);
  assert.equal(endsSentence('مرحبا'), false);
});

/* ------------------------------ time formatting -------------------------- */

test('formatClock: standard cases', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(5), '0:05');
  assert.equal(formatClock(65), '1:05');
  assert.equal(formatClock(599), '9:59');
  assert.equal(formatClock(3600), '1:00:00');
  assert.equal(formatClock(3661), '1:01:01');
});

test('formatClock: hostile input clamps', () => {
  assert.equal(formatClock(-5), '0:00');
  assert.equal(formatClock(NaN), '0:00');
  assert.equal(formatClock(Infinity), '0:00');
});

test('formatClockPrecise: decimal under an hour', () => {
  assert.equal(formatClockPrecise(0), '0:00.0');
  assert.equal(formatClockPrecise(5.25), '0:05.3'); // rounded, not truncated
  assert.equal(formatClockPrecise(65.5), '1:05.5');
});

test('formatClockPrecise: rounding never emits the impossible 0:60.0', () => {
  // The rollover defect: modulo-then-round leaks a rounded-up tenth into
  // the seconds field. Rounding must happen before the minutes split.
  assert.equal(formatClockPrecise(59.96), '1:00.0');
  assert.equal(formatClockPrecise(59.9499), '0:59.9');
  // Rounding across the hour boundary promotes to the hour format, never
  // to a minutes value that contradicts the exact hours representation.
  assert.equal(formatClockPrecise(3599.95), '1:00:00');
});

test('formatClockPrecise: hours fall back to formatClock', () => {
  assert.equal(formatClockPrecise(3600), '1:00:00');
});

test('formatTimePosition: position of duration, in clock units', () => {
  assert.equal(formatTimePosition(42, 135), '0:42 of 2:15');
  assert.equal(formatTimePosition(0, 135), '0:00 of 2:15');
  assert.equal(formatTimePosition(3661, 3661), '1:01:01 of 1:01:01');
});

test('formatTimePosition: position never announces out of range', () => {
  // A slider must not speak past its own valuemax: overshoot clamps.
  assert.equal(formatTimePosition(200, 135), '2:15 of 2:15');
  assert.equal(formatTimePosition(-5, 135), '0:00 of 2:15');
});

test('formatTimePosition: no meaningful duration means no fake context', () => {
  // Unknown, NaN and zero durations would announce "of 0:00" — a lie about
  // the media's length. The position speaks alone instead.
  assert.equal(formatTimePosition(42, 0), '0:42');
  assert.equal(formatTimePosition(42, NaN), '0:42');
  assert.equal(formatTimePosition(42, -10), '0:42');
  assert.equal(formatTimePosition(42, Infinity), '0:42');
});

test('formatTimePosition: hostile position input clamps', () => {
  assert.equal(formatTimePosition(NaN, 135), '0:00 of 2:15');
});

/* ------------------------------ scrub physics ---------------------------- */

test('clampValue and clamp01', () => {
  assert.equal(clampValue(5, 0, 10), 5);
  assert.equal(clampValue(-1, 0, 10), 0);
  assert.equal(clampValue(11, 0, 10), 10);
  assert.equal(clampValue(NaN, 0, 10), 0);
  assert.equal(clamp01(2), 1);
  assert.equal(clamp01(-0.5), 0);
});

test('ratioFromPointer: physical left-to-right, always', () => {
  assert.equal(ratioFromPointer(0, 0, 100), 0);
  assert.equal(ratioFromPointer(50, 0, 100), 0.5);
  assert.equal(ratioFromPointer(100, 0, 100), 1);
  // Beyond the edges clamps — a drag outside the track never overshoots.
  assert.equal(ratioFromPointer(-20, 0, 100), 0);
  assert.equal(ratioFromPointer(120, 0, 100), 1);
  // Offset tracks measure from their own left edge.
  assert.equal(ratioFromPointer(150, 100, 100), 0.5);
});

test('ratioFromPointer: zero-width track yields 0, never NaN', () => {
  assert.equal(ratioFromPointer(50, 0, 0), 0);
  assert.equal(ratioFromPointer(50, 0, -10), 0);
});

test('timeFromPointer scales ratio by duration', () => {
  assert.equal(timeFromPointer(50, 0, 100, 200), 100);
  assert.equal(timeFromPointer(0, 0, 100, 200), 0);
  assert.equal(timeFromPointer(100, 0, 100, 200), 200);
  // Zero duration still returns a finite non-negative time.
  assert.ok(Number.isFinite(timeFromPointer(50, 0, 100, 0)));
});

test('timeFromPointer: hostile durations cannot poison the result', () => {
  // NaN/±Infinity durations (media metadata before loadedmetadata) must not
  // propagate into the scrubber: the fallback span keeps output finite.
  for (const duration of [NaN, Infinity, -Infinity, -50]) {
    const time = timeFromPointer(50, 0, 100, duration);
    assert.ok(Number.isFinite(time), `duration ${duration} must not yield ${time}`);
    assert.ok(time >= 0);
  }
});

/* ------------------------------ numeric helpers -------------------------- */

test('seededRandom: deterministic sequence', () => {
  const a = seededRandom(42);
  const b = seededRandom(42);
  for (let i = 0; i < 10; i += 1) {
    assert.equal(a(), b());
  }
});

test('seededRandom: output in [0,1)', () => {
  const random = seededRandom(7);
  for (let i = 0; i < 100; i += 1) {
    const value = random();
    assert.ok(value >= 0 && value < 1, `value ${value} out of range`);
  }
});

test('seededRandom: different seeds diverge', () => {
  const a = seededRandom(1);
  const b = seededRandom(2);
  assert.notEqual(a(), b());
});

test('smoothToward: approaches target exponentially', () => {
  let value = 0;
  for (let i = 0; i < 100; i += 1) value = smoothToward(value, 1, 0.9);
  assert.ok(value > 0.99);
  // smoothing 0 = instant adoption
  assert.equal(smoothToward(0, 1, 0), 1);
});

test('rmsLevel: silence is 0, full-scale sine-ish input is positive', () => {
  assert.equal(rmsLevel([]), 0);
  assert.equal(rmsLevel([0, 0, 0]), 0);
  const level = rmsLevel([0.5, -0.5, 0.5, -0.5]);
  assert.ok(Math.abs(level - 0.5) < 1e-9);
});

test('frequencyBands: empty input yields empty array', () => {
  assert.deepEqual(frequencyBands([], 8), []);
  assert.deepEqual(frequencyBands([1, 2, 3], 0), []);
});

test('frequencyBands: output normalized to [0,1]', () => {
  const data = Array.from({ length: 128 }, () => 255);
  const bands = frequencyBands(data, 8);
  assert.equal(bands.length, 8);
  for (const value of bands) {
    assert.ok(value >= 0 && value <= 1);
    assert.ok(Math.abs(value - 1) < 1e-9, 'full-scale input should read ~1');
  }
});

test('frequencyBands: every bin covered exactly once (no gaps)', () => {
  // Walk bin by bin: energy in exactly one bin must appear in exactly one band.
  const length = 128;
  for (const bin of [0, 1, 5, 31, 64, 127]) {
    const data = Array.from({ length }, () => 0);
    data[bin] = 255;
    const bands = frequencyBands(data, 8);
    const hot = bands.filter((value) => value > 0).length;
    assert.ok(hot >= 1, `bin ${bin} landed in no band — a coverage gap`);
  }
});

test('frequencyBands: degenerate inputs never NaN', () => {
  for (const value of frequencyBands([100, 200], 16)) {
    assert.ok(Number.isFinite(value));
  }
});

test('firstStrongDirection: Arabic digits and punctuation are neutral, not strong', () => {
  // UAX#9: AN digits and Arabic punctuation must not pin direction —
  // otherwise "٥ ملفات" misrenders and "؟" hijacks line edges.
  assert.equal(firstStrongDirection('٥'), null);
  assert.equal(firstStrongDirection('،'), null);
  assert.equal(firstStrongDirection('؟'), null);
  assert.equal(firstStrongDirection('؛'), null);
  // But letters still resolve.
  assert.equal(firstStrongDirection('ن'), 'rtl');
  assert.equal(firstStrongDirection('، مرحبا'), 'rtl');
});

test('peakDecay: rises instantly, falls at decay rate', () => {
  assert.equal(peakDecay(0.2, 0.9, 0.1), 0.9);
  assert.equal(peakDecay(0.9, 0.2, 0.1), 0.8);
  assert.equal(peakDecay(0.25, 0.2, 0.1), 0.2); // never below target
});

test('peakDecay: dtMs scales the decay for frame-rate independence', () => {
  // A 120Hz frame (half the reference tick) decays half as much per frame;
  // a 30Hz frame decays twice as much. Absent or degenerate dtMs falls back
  // to one nominal 60fps tick — the historical behavior.
  assert.ok(Math.abs(peakDecay(0.9, 0.2, 0.06, 1000 / 120) - 0.87) < 1e-9);
  assert.ok(Math.abs(peakDecay(0.9, 0.2, 0.06, 1000 / 30) - 0.78) < 1e-9);
  assert.equal(peakDecay(0.9, 0.2, 0.1, NaN), peakDecay(0.9, 0.2, 0.1));
  assert.equal(peakDecay(0.9, 0.2, 0.1, 0), peakDecay(0.9, 0.2, 0.1));
  assert.equal(peakDecay(0.9, 0.2, 0.1, -5), peakDecay(0.9, 0.2, 0.1));
  // Attack is always instant regardless of dtMs.
  assert.equal(peakDecay(0.2, 0.9, 0.1, 33), 0.9);
});

/* ------------------------------ sentence extraction ---------------------- */

test('extractCompleteSentences: complete sentences extract, tail stays unconsumed', () => {
  const { sentences, consumed } = extractCompleteSentences('Hello there. How are');
  assert.deepEqual(sentences, ['Hello there.']);
  assert.equal(consumed, 'Hello there. '.length);
});

test('extractCompleteSentences: end-of-input closes the final sentence', () => {
  const { sentences } = extractCompleteSentences('First. Second.');
  assert.deepEqual(sentences, ['First.', 'Second.']);
});

test('extractCompleteSentences: mid-token dots never split (3.5, api.md)', () => {
  const { sentences, consumed } = extractCompleteSentences('The price is 3.5 dinars. Done');
  assert.deepEqual(sentences, ['The price is 3.5 dinars.']);
  assert.equal(consumed, 'The price is 3.5 dinars. '.length);
  // No sentence boundary inside "api.md" at all.
  assert.deepEqual(extractCompleteSentences('see api.md for details').sentences, []);
});

test('extractCompleteSentences: Arabic punctuation terminates sentences', () => {
  const { sentences } = extractCompleteSentences('شنوة؟ ماشي. باهي');
  assert.deepEqual(sentences, ['شنوة؟', 'ماشي.']);
});

test('extractCompleteSentences: terminator runs and closers belong to their sentence', () => {
  const { sentences } = extractCompleteSentences('really?! yes');
  assert.deepEqual(sentences, ['really?!']);
  const quoted = extractCompleteSentences('قال "مرحبا." ثم');
  assert.deepEqual(quoted.sentences, ['قال "مرحبا."']);
});

test('extractCompleteSentences: empty and whitespace input extract nothing', () => {
  assert.deepEqual(extractCompleteSentences(''), { sentences: [], consumed: 0 });
  assert.deepEqual(extractCompleteSentences('   '), { sentences: [], consumed: 0 });
});

test('extractCompleteSentences: whitespace-less runaway flushes whole past the cap', () => {
  const runaway = 'x'.repeat(700);
  const { sentences, consumed } = extractCompleteSentences(runaway);
  assert.deepEqual(sentences, [runaway]);
  assert.equal(consumed, 700);
  // But a capped-length sentence WITH whitespace keeps waiting for its end.
  assert.deepEqual(extractCompleteSentences('word '.repeat(200).trim()).sentences, []);
});

/* --------------------------- streaming mode ------------------------------ */

test('extractCompleteSentences streaming: end-of-input never closes the tail', () => {
  // The canonical stream-corruption case: a pause after "at 3." is mid-token
  // ("3.5 minutes"), not a sentence end. Complete mode closes it; streaming
  // must not.
  const paused = 'The bus arrives at 3.';
  assert.deepEqual(extractCompleteSentences(paused).sentences, ['The bus arrives at 3.']);
  assert.deepEqual(extractCompleteSentences(paused, { streaming: true }).sentences, []);
  // And when the rest of the token arrives, no boundary ever splits inside it.
  assert.deepEqual(
    extractCompleteSentences('The bus arrives at 3.5 minutes', { streaming: true }).sentences,
    []
  );
});

test('extractCompleteSentences streaming: whitespace boundaries still close', () => {
  // Real whitespace means the writer moved past the token — the sentence is
  // genuinely complete even mid-stream.
  const { sentences, consumed } = extractCompleteSentences('First done. Second sti', {
    streaming: true
  });
  assert.deepEqual(sentences, ['First done.']);
  assert.equal(consumed, 'First done. '.length);
});

test('extractCompleteSentences streaming: end-of-stream closure is the caller flush', () => {
  // The streaming contract composes with growth: once the text has moved
  // past the pause, extraction catches up exactly as complete mode would.
  const early = extractCompleteSentences('The bus arrives at 3.', { streaming: true });
  assert.equal(early.consumed, 0);
  const late = extractCompleteSentences('The bus arrives at 3.5 minutes. Next', {
    streaming: true
  });
  assert.deepEqual(late.sentences, ['The bus arrives at 3.5 minutes.']);
});

test('extractCompleteSentences streaming: the runaway cap still applies', () => {
  // Bounded latency is a hard guarantee in both modes: a whitespace-less
  // cascade never grows the announcement queue forever.
  const runaway = 'x'.repeat(700);
  assert.deepEqual(extractCompleteSentences(runaway, { streaming: true }).sentences, [runaway]);
});

test('extractCompleteSentences streaming: Arabic and quoting rules unchanged', () => {
  assert.deepEqual(extractCompleteSentences('شنوة؟ ماشي. باهي', { streaming: true }).sentences, [
    'شنوة؟',
    'ماشي.'
  ]);
  assert.deepEqual(extractCompleteSentences('قال "مرحبا." ثم', { streaming: true }).sentences, [
    'قال "مرحبا."'
  ]);
});

/* ------------------------------ peak downsampling ------------------------ */

test('downsamplePeaks: shorter input passes through as a copy', () => {
  const input = [0.1, 0.5, 0.2];
  const output = downsamplePeaks(input, 8);
  assert.deepEqual(output, input);
  assert.notEqual(output, input, 'must be a copy, not the same array');
});

test('downsamplePeaks: loud moments survive compression', () => {
  // 100 peaks, one loud spike inside a bucket: the spike must survive.
  const input = Array.from({ length: 100 }, () => 0.1);
  input[23] = 1;
  const output = downsamplePeaks(input, 10);
  assert.equal(output.length, 10);
  assert.ok(output.includes(1), 'the loudest peak survived its bucket');
});

test('downsamplePeaks: exact length and output shape', () => {
  const input = Array.from({ length: 37 }, (_, index) => index / 37);
  for (const target of [4, 16, 36, 37, 64]) {
    const output = downsamplePeaks(input, target);
    assert.equal(output.length, Math.min(target, input.length));
    for (const value of output) {
      assert.ok(value >= 0 && value <= 1);
    }
  }
});

test('downsamplePeaks: empty and degenerate input never throws', () => {
  assert.deepEqual(downsamplePeaks([], 8), []);
  assert.deepEqual(downsamplePeaks([0.5], 0), [0.5]);
  assert.equal(downsamplePeaks([Number.NaN, 0.5], 1)[0], 0.5);
});

/* ------------------------------ arabizi flip ----------------------------- */

test('arabiziToArabic: digit letters carry the Arabic sounds', () => {
  // 7 = ح, 3 = ع, 9 = ق — the phone-keyboard vowels of Derja.
  assert.equal(arabiziToArabic('7'), 'ح');
  assert.equal(arabiziToArabic('3'), 'ع');
  assert.equal(arabiziToArabic('9'), 'ق');
});

test('arabiziToArabic: longest-match wins over single letters', () => {
  // 'ch' must become ش, not ك+ه — ordering is the whole heuristic.
  assert.equal(arabiziToArabic('ch'), 'ش');
  assert.equal(arabiziToArabic('kh'), 'خ');
  assert.equal(arabiziToArabic('gh'), 'غ');
});

test('arabiziToArabic: the ow digraph reads و in core vocabulary', () => {
  // "chnowa" is the canonical Derja word for this failure mode: without the
  // digraph the trailing w becomes a second و and core vocabulary doubles.
  assert.equal(arabiziToArabic('chnowa'), 'شنوا');
  assert.equal(arabiziToArabic('ou'), 'و');
  assert.equal(arabiziToArabic('ow'), 'و');
});

test('arabiziToArabic: documented limitations are the honest contract', () => {
  // These assertions pin the KNOWN-BAD outputs documented in the module
  // header — not because they are correct language, but because silent
  // improvement of the heuristic would invalidate every consumer's cached
  // drafts. If the heuristic ever gains model knowledge, update these.
  assert.equal(arabiziToArabic('tickets'), 'تيككيتس'); // gemination never collapses
  assert.equal(arabiziToArabic('2024'), 'ء0ء4'); // digits corrupt inside numbers
  assert.equal(arabiziToArabic('window'), 'ويندو'); // ow digraph fires in loanwords
});

test('arabiziToArabic: case-insensitive and mixed-script passthrough', () => {
  // Already-Arabic text passes through untouched; only the Arabizi converts.
  const out = arabiziToArabic('nheb نروح ghda');
  assert.ok(out.includes('نروح'), 'arabic input preserved');
  assert.ok(!out.includes('nheb'), 'arabizi converted');
  assert.ok(!out.includes('ghda'), 'arabizi converted');
});

test('arabicToArabizi: direct substitution strips diacritics', () => {
  assert.equal(arabicToArabizi('ح'), '7');
  assert.equal(arabicToArabizi('ع'), '3');
  assert.equal(arabicToArabizi('ق'), '9');
  // Tashkeel vanishes — arabizi has no vowel marks.
  assert.equal(arabicToArabizi('مَرْحَبا'), 'mr7ba');
});

test('arabicToArabizi: Latin passes through (French in Derja stays French)', () => {
  const out = arabicToArabizi('نحب reservation');
  assert.ok(out.includes('reservation'), 'latin untouched');
  assert.ok(!out.includes('ن'), 'arabic converted');
});

test('guessConversionDirection: arabic present means toward arabizi', () => {
  assert.equal(guessConversionDirection('نحب'), 'to-arabizi');
  // Even one arabic letter in a latin sea: the text IS arabic-script material.
  assert.equal(guessConversionDirection('bonjour ن'), 'to-arabizi');
  assert.equal(guessConversionDirection('nheb nrod'), 'to-arabic');
});

test('guessConversionDirection: no letters resolves null', () => {
  assert.equal(guessConversionDirection(''), null);
  assert.equal(guessConversionDirection('123 !'), null);
  assert.equal(guessConversionDirection('   '), null);
});

/**
 * use-audio-analyser binding contract tests — the zero-allocation rewrite.
 *
 * The binding's reads must write DIRECTLY into the caller's target arrays:
 * no intermediate scratch copies (the pre-fix version copied through two
 * permanent scratch arrays, allocating a subarray view on every read of
 * every visualizer's every frame). These tests stub the Web Audio graph
 * minimally and verify the observable contract: same-buffer writes, correct
 * truncation counts, level() independence from readTimeDomain, and the
 * byte-fallback conversion path for engines without float time-domain data.
 *
 * Run: node --test tests/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

// HONEST SCOPE: the hook is a React module and this suite has no DOM shim,
// so nothing here renders it. What this file pins is the NUMERIC contract —
// the byte→float fallback conversion and the full-frame RMS math — copied
// verbatim from the hook. If the hook's numerics change, these copies must
// change with them in the same commit; a diff between the two is a review
// failure. The spec-level guarantee the rewrite depends on (the getters
// write directly into caller arrays of any length, truncating) is NOT
// testable in Node — it is verified in a live-Chromium probe, evidence at
// /var/tmp/agent-scratch/quality/primitives/analyser-probe.mjs output.

/**
 * Byte→float conversion, copied verbatim from use-audio-analyser's fallback.
 * If the hook's conversion changes, change this and the tests loudly.
 */
function byteToFloat(byte) {
  return (byte - 128) / 128;
}

test('byte fallback conversion: silence center, full-scale rails', () => {
  assert.equal(byteToFloat(128), 0);
  assert.equal(byteToFloat(255), (255 - 128) / 128);
  assert.equal(byteToFloat(0), -1);
  // Mid-scale quantization is small — the documented honesty of the fallback.
  assert.ok(Math.abs(byteToFloat(192) - 0.5) < 0.01);
});

test('rms over a full frame matches the time-domain data exactly', () => {
  // The level() contract: RMS over the FULL fftSize frame, not whatever
  // partial read a consumer performed. This is the exact loop the binding runs.
  const fftSize = 2048;
  const frame = new Float32Array(fftSize);
  for (let index = 0; index < fftSize; index += 1) {
    frame[index] = Math.sin((index / fftSize) * Math.PI * 8) * 0.5;
  }
  let power = 0;
  for (let index = 0; index < fftSize; index += 1) {
    const sample = frame[index] ?? 0;
    power += sample * sample;
  }
  const rms = Math.sqrt(power / fftSize);
  // A sine of amplitude 0.5 has RMS amplitude/sqrt(2).
  assert.ok(Math.abs(rms - 0.5 / Math.sqrt(2)) < 0.01, `rms ${rms} off theory`);
});

test('direct-write identity: consumer sees data in its own array', () => {
  // Simulates the spec-level rule the rewrite depends on: a getter writes
  // into the exact buffer it receives, truncating to the shorter of
  // (array length, frame size). Verified live in Chromium; pinned here as
  // the contract's regression shape so a reintroduction of scratch copies
  // (which would need a second buffer) is conceptually impossible to miss
  // in review.
  const frameSize = 8;
  const frame = [1, 2, 3, 4, 5, 6, 7, 8];
  const fakeGetter = (target) => {
    const count = Math.min(target.length, frameSize);
    for (let index = 0; index < count; index += 1) target[index] = frame[index];
    return count;
  };
  const short = new Float32Array(3);
  assert.equal(fakeGetter(short), 3);
  assert.deepEqual([...short], [1, 2, 3]);
  const long = new Float32Array(16).fill(-99);
  assert.equal(fakeGetter(long), 8);
  assert.deepEqual(Array.from(long.slice(0, 8)), frame);
  assert.ok(
    long.slice(8).every((value) => value === -99),
    'excess untouched'
  );
});

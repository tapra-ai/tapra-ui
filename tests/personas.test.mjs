/**
 * Persona matrix audit — the machine-checked half of the persona docs page.
 * The matrix (src/lib/personas.ts) is data with a contract: every job cell
 * resolves to coverage that exists, a gap that is fully specified, or a
 * rejection that is defended. Anything else fails here.
 *
 * Run: node --test tests/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { checkPersonas } from '../scripts/check-personas.mjs';
import { PERSONAS, filedGaps, filedRejections, matrixStats } from '../src/lib/personas.ts';

test('persona matrix: zero blank, dangling or ambiguous cells', () => {
  assert.deepEqual(checkPersonas(), []);
});

test('persona matrix: counts are internally consistent', () => {
  const stats = matrixStats();
  assert.equal(stats.personas, 8);
  assert.equal(stats.jobs, stats.covered + stats.gaps + stats.rejected);
  assert.ok(stats.jobs >= 24, 'exhaustive means real breadth, not three jobs per persona');
});

test('persona matrix: derived indexes cover every filed cell exactly once', () => {
  const gaps = filedGaps();
  const rejections = filedRejections();
  const stats = matrixStats();

  const gapReferences = gaps.reduce((count, gap) => count + gap.personas.length, 0);
  assert.equal(gapReferences, stats.gaps, 'every gap cell indexed');
  assert.equal(rejections.length, stats.rejected, 'every rejected cell indexed');

  for (const gap of gaps) {
    assert.ok(gap.personas.length >= 1);
    for (const id of gap.personas) {
      assert.ok(
        PERSONAS.some((persona) => persona.id === id),
        `gap ${gap.spec.name} references unknown persona ${id}`
      );
    }
  }
});

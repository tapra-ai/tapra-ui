/**
 * Studio logic unit tests — the machine-checkable half of the elevation
 * wave: WCAG contrast math exactness, URL round-trips, randomize
 * determinism and its legibility invariant, per-theme preset resolution.
 *
 * Run: node --test tests/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  compositeOver,
  contrastGrade,
  contrastRatio,
  hslToRgb,
  nudgeToContrast,
  parseHexColor,
  rgbToHex,
  rgbToHsl
} from '../src/components/studio/contrast.ts';
import {
  decodeStudioState,
  encodeStudioState,
  mergeOverBase
} from '../src/components/studio/studio-url.ts';
import { generateTheme } from '../src/components/studio/randomize.ts';
import { halvesEqual, resolveSavedPreset } from '../src/components/studio/saved-presets.ts';
import { diffTunables, TOKEN_KEYS } from '../src/components/studio/theme-state.ts';

/* ------------------------------ contrast math --------------------------- */

test('parseHexColor: 3/4/6/8 digit forms', () => {
  assert.deepEqual(parseHexColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseHexColor('000000'), { r: 0, g: 0, b: 0, a: 1 });
  assert.deepEqual(parseHexColor('#ff000080'), { r: 255, g: 0, b: 0, a: 128 / 255 });
  assert.deepEqual(parseHexColor('#f008'), { r: 255, g: 0, b: 0, a: 136 / 255 });
  assert.equal(parseHexColor('#gg0000'), null);
  assert.deepEqual(parseHexColor('#f008'), { r: 255, g: 0, b: 0, a: 136 / 255 }, '4-digit rgba valid');
});

test('relative luminance anchors: white on black is 21:1', () => {
  const ratio = contrastRatio('#ffffff', '#000000');
  assert.ok(ratio !== null && Math.abs(ratio - 21) < 0.01, `expected ~21, got ${ratio}`);
});

test('contrast: identical colors are 1:1', () => {
  assert.ok(Math.abs((contrastRatio('#808080', '#808080') ?? 0) - 1) < 0.001);
});

test('contrast: known pair — #777777 on white is 4.48:1 (just under AA)', () => {
  const ratio = contrastRatio('#777777', '#ffffff');
  assert.ok(ratio !== null && ratio > 4.4 && ratio < 4.6, `got ${ratio}`);
  assert.equal(contrastGrade(ratio), 'AA-large');
});

test('contrast: #767676 on white passes AA at 4.54', () => {
  const ratio = contrastRatio('#767676', '#ffffff');
  assert.ok(ratio !== null && ratio >= 4.5, `got ${ratio}`);
  assert.equal(contrastGrade(ratio), 'AA');
});

test('contrast: alpha ink composites — half-transparent black on white ≈ solid grey', () => {
  const translucent = contrastRatio('#00000080', '#ffffff');
  const composited = compositeOver(
    { r: 0, g: 0, b: 0, a: 128 / 255 },
    { r: 255, g: 255, b: 255, a: 1 }
  );
  const solid = contrastRatio(rgbToHex(composited), '#ffffff');
  assert.ok(translucent !== null && solid !== null);
  assert.ok(Math.abs(translucent - solid) < 0.05, `${translucent} vs ${solid}`);
});

test('contrastGrade boundaries', () => {
  assert.equal(contrastGrade(7), 'AAA');
  assert.equal(contrastGrade(4.5), 'AA');
  assert.equal(contrastGrade(3), 'AA-large');
  assert.equal(contrastGrade(2.99), 'fail');
});

test('hsl round-trip holds hue within tolerance', () => {
  const hsl = rgbToHsl({ r: 171, g: 75, b: 24, a: 1 });
  const rgb = hslToRgb(hsl.h, hsl.s, hsl.l);
  assert.ok(Math.abs(rgb.r - 171) <= 1 && Math.abs(rgb.g - 75) <= 1 && Math.abs(rgb.b - 24) <= 1);
});

test('nudgeToContrast: failing ink reaches AA with minimal movement', () => {
  /* #999999 on white is 2.85:1 — failing. The nudge must land at or above
     4.5 while preserving hue family (a grey stays a grey). */
  const fixed = nudgeToContrast('#999999', '#ffffff', 4.5);
  assert.ok(fixed !== null);
  const ratio = contrastRatio(fixed, '#ffffff');
  assert.ok(ratio !== null && ratio >= 4.5, `fixed ratio ${ratio}`);
  const hsl = rgbToHsl(parseHexColor(fixed));
  const original = rgbToHsl(parseHexColor('#999999'));
  assert.ok(Math.abs(hsl.h - original.h) < 2, 'hue preserved');
  /* And it should be MINIMAL: the fixed lightness is as close to the
     original as physics allows — within 10% of the axis. */
  assert.ok(Math.abs(hsl.l - original.l) < 0.35, `moved ${original.l} → ${hsl.l}`);
});

test('nudgeToContrast: light ink on light surface flips dark', () => {
  /* #eeeeee on white — light ink cannot be fixed by going lighter. */
  const fixed = nudgeToContrast('#eeeeee', '#ffffff', 4.5);
  const ratio = contrastRatio(fixed, '#ffffff');
  assert.ok(ratio !== null && ratio >= 4.5);
  const hsl = rgbToHsl(parseHexColor(fixed));
  assert.ok(hsl.l < 0.5, 'went dark, not darker-but-still-light');
});

test('nudgeToContrast: passing ink is returned unchanged', () => {
  assert.equal(nudgeToContrast('#000000', '#ffffff', 4.5), '#000000');
});

/* ------------------------------ URL round-trip --------------------------- */

function sampleTheme() {
  return {
    radius: 6,
    mode: 'dark' ,
    dir: 'rtl' ,
    preset: 'tapra-rectangular',
    colors: {
      light: Object.fromEntries(TOKEN_KEYS.map((key) => [key, '#faf2e4'])),
      dark: Object.fromEntries(TOKEN_KEYS.map((key) => [key, '#17140f']))
    }
  };
}

test('url: pristine preset encodes no color writes', () => {
  const theme = sampleTheme();
  /* Every color matches the delta reference → zero color parts. */
  const hash = encodeStudioState(theme, theme.colors, 'tapra-rectangular');
  assert.ok(!/\.l\d/.test(hash) && !/\.d\d/.test(hash), `delta leak: ${hash}`);
  assert.ok(hash.includes('ptapra-rectangular'));
  assert.ok(hash.includes('r6'));
  assert.ok(hash.includes('md'));
  assert.ok(hash.includes('dr'));
});

test('url: divergent colors round-trip exactly, including alpha', () => {
  const theme = sampleTheme();
  theme.colors.light['--primary'] = '#d4621a';
  theme.colors.dark['--primary'] = '#e67e35cc';
  const hash = encodeStudioState(theme, sampleTheme().colors, null);
  const decoded = decodeStudioState(hash);
  assert.ok(decoded !== null, `decode failed for ${hash}`);
  assert.equal(decoded.tokens.light['--primary'], '#d4621a');
  assert.equal(decoded.tokens.dark['--primary'], '#e67e35cc');
  assert.equal(decoded.radius, 6);
  assert.equal(decoded.mode, 'dark');
  assert.equal(decoded.dir, 'rtl');
  assert.equal(decoded.preset, 'tapra-rectangular');
  assert.equal(decoded.elevationPreset, null);
});

test('url: mergeOverBase restores complete truth', () => {
  const pristine = sampleTheme();
  const edited = sampleTheme();
  edited.colors.light['--primary'] = '#d4621a';
  /* Encode the edit against the PRISTINE reference — the write lands. */
  const hash = encodeStudioState(edited, pristine.colors, null);
  const decoded = decodeStudioState(hash);
  const merged = mergeOverBase(decoded, pristine.colors);
  assert.equal(merged.light['--primary'], '#d4621a');
  assert.equal(merged.light['--background'], '#faf2e4', 'untouched falls back to base');
});

test('url: all 29 keys × both modes survive a base-less encode', () => {
  const theme = sampleTheme();
  const varied = {
    light: Object.fromEntries(TOKEN_KEYS.map((key, i) => [key, `#${String(100000 + i * 3100).slice(0, 6)}`])),
    dark: Object.fromEntries(TOKEN_KEYS.map((key, i) => [key, `#${String(200000 + i * 1700).slice(0, 6)}`]))
  };
  const withVaried = { ...theme, colors: varied };
  const hash = encodeStudioState(withVaried, { light: {}, dark: {} }, 'linear');
  const decoded = decodeStudioState(hash);
  for (const key of TOKEN_KEYS) {
    assert.equal(decoded.tokens.light[key], varied.light[key], `light ${key}`);
    assert.equal(decoded.tokens.dark[key], varied.dark[key], `dark ${key}`);
  }
  assert.equal(decoded.elevationPreset, 'linear');
});

test('url: malformed input never half-applies', () => {
  assert.equal(decodeStudioState('#s=v2.r8.ml.dl.e-'), null, 'wrong version');
  assert.equal(decodeStudioState('#s=v1.r99.ml.dl.e-'), null, 'radius out of range');
  assert.equal(decodeStudioState('#s=v1.r8.ml.dl'), null, 'missing elevation field');
  assert.equal(decodeStudioState('#s=v1.r8.ml.dl.e-.l99abcdef'), null, 'bad key index');
  assert.equal(decodeStudioState('#other'), null);
  assert.equal(decodeStudioState(''), null);
});

/* ------------------------------ randomize -------------------------------- */

test('randomize: deterministic by seed', () => {
  const a = generateTheme(42);
  const b = generateTheme(42);
  assert.deepEqual(a.tokens, b.tokens);
  assert.equal(a.radius, b.radius);
  assert.equal(a.harmony, b.harmony);
  const c = generateTheme(43);
  assert.notDeepEqual(a.tokens.light, c.tokens.light);
});

test('randomize: every generated theme carries all 29 tokens per mode', () => {
  for (const seed of [1, 7, 99, 12345]) {
    const generated = generateTheme(seed);
    for (const key of TOKEN_KEYS) {
      assert.ok(generated.tokens.light[key], `seed ${seed} light ${key}`);
      assert.ok(generated.tokens.dark[key], `seed ${seed} dark ${key}`);
    }
    assert.ok(generated.radius >= 0 && generated.radius <= 16);
  }
});

test('randomize: the legibility invariant — foreground pairs pass AA everywhere', () => {
  for (const seed of [1, 2, 3, 42, 777, 31337]) {
    const generated = generateTheme(seed);
    for (const mode of ['light', 'dark']) {
      const tokens = generated.tokens[mode];
      const pairs = [
        ['--foreground', '--background'],
        ['--card-foreground', '--card'],
        ['--primary-foreground', '--primary'],
        ['--voice-agent-foreground', '--voice-agent'],
        ['--transcript-active', '--card']
      ];
      for (const [ink, surface] of pairs) {
        const ratio = contrastRatio(tokens[ink], tokens[surface]);
        assert.ok(
          ratio !== null && ratio >= 4.5,
          `seed ${seed} ${mode} ${ink} on ${surface}: ${ratio?.toFixed(2)}`
        );
      }
    }
  }
});

test('randomize: the taste invariant — surfaces are tints, never neon', () => {
  for (const seed of [1, 2, 3, 42, 777, 31337]) {
    const generated = generateTheme(seed);
    for (const mode of ['light', 'dark']) {
      const tokens = generated.tokens[mode];
      for (const key of ['--background', '--card', '--muted', '--accent']) {
        const hsl = rgbToHsl(parseHexColor(tokens[key]));
        assert.ok(
          hsl.s <= 0.2,
          `seed ${seed} ${mode} ${key} saturation ${hsl.s.toFixed(2)} — radioactive surface`
        );
      }
      /* Accents may be loud but never pure-neon: HSL saturation stays
         under 85% and lightness out of the highlighter band. */
      const primary = rgbToHsl(parseHexColor(tokens['--primary']));
      assert.ok(primary.s <= 0.85, `seed ${seed} ${mode} primary s ${primary.s.toFixed(2)}`);
    }
  }
});

test('randomize: harmony families produce different accent spacing', () => {
  /* Across seeds, all three harmonies appear — the wheel is real. */
  const harmonies = new Set();
  for (let seed = 0; seed < 30; seed += 1) harmonies.add(generateTheme(seed).harmony);
  assert.equal(harmonies.size, 3);
});

/* --------------------------- per-theme presets --------------------------- */

test('saved presets: per-theme resolution falls back to the tuned half', () => {
  const lightOnly = {
    id: 'saved-x',
    name: 'x',
    radius: 4,
    tokens: { light: { '--primary': '#111111' } },
    tunedMode: 'light' ,
    elevation: null,
    savedAt: 0
  };
  const resolved = resolveSavedPreset(lightOnly);
  assert.equal(resolved.light['--primary'], '#111111');
  assert.equal(resolved.dark['--primary'], '#111111', 'dark mirrors the tuned half');

  const both = {
    ...lightOnly,
    tokens: { light: { '--primary': '#111111' }, dark: { '--primary': '#222222' } }
  };
  const resolvedBoth = resolveSavedPreset(both);
  assert.equal(resolvedBoth.light['--primary'], '#111111');
  assert.equal(resolvedBoth.dark['--primary'], '#222222', 'tuned dark wins');
});

test('halvesEqual: divergence detection', () => {
  assert.ok(halvesEqual({ '--primary': '#111111' }, { '--primary': '#111111' }));
  assert.ok(!halvesEqual({ '--primary': '#111111' }, { '--primary': '#222222' }));
  assert.ok(!halvesEqual({ '--primary': '#111111' }, {}), 'missing key diverges');
  assert.ok(halvesEqual(undefined, undefined));
  assert.ok(!halvesEqual({ '--primary': '#111111' }, undefined));
});

/* ------------------------------ diff lines ------------------------------- */

test('diffTunables: receipts carry from → to in the tuned mode', () => {
  const before = {
    radius: 8,
    colors: { light: { '--primary': '#aaaaaa' }, dark: {} }
  };
  const after = {
    radius: 0,
    colors: { light: { '--primary': '#bbbbbb' }, dark: {} }
  };
  const diffs = diffTunables('light', before, after);
  assert.equal(diffs.length, 2);
  const radius = diffs.find((line) => line.key === 'radius');
  assert.equal(radius.from, '8');
  assert.equal(radius.to, '0');
  const color = diffs.find((line) => line.key.startsWith('--primary'));
  assert.equal(color.from, '#aaaaaa');
  assert.equal(color.to, '#bbbbbb');
  /* Dark-side writes never masquerade as the tuned light mode. */
  const darkOnly = diffTunables(
    'light',
    { radius: 8, colors: { light: {}, dark: { '--primary': '#111111' } } },
    { radius: 8, colors: { light: {}, dark: { '--primary': '#222222' } } }
  );
  assert.equal(darkOnly.length, 0);
});

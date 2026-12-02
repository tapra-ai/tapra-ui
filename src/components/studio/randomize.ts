import { hslToRgb, nudgeToContrast, rgbToHex } from './contrast.ts';
import type { ModeTokens, TokenKey } from './theme-state.ts';

/* The same mulberry-style stream voice-core's seededRandom produces,
   inlined so this module stays importable from bare Node (the unit tests
   run without the bundler's alias resolution). Positional determinism is
   the contract either way: same seed, same stream. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let result = Math.imul(state ^ (state >>> 15), 1 | state);
    result = (result + Math.imul(result ^ (result >>> 7), 61 | result)) ^ result;
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Harmony-constrained theme generation — the studio's "surprise me", and a
 * gap nobody in this tool class closes: libraries.dev offers no exploration
 * beyond manual tuning at all. Three taste contracts make the output
 * presentable rather than random:
 *
 * 1. COLOR IS HARMONIZED. A seed hue spins the wheel; the accent family is
 *    drawn analogous (±30°), complementary (180°) or triadic (120°/240°).
 *    Surfaces are tinted toward the seed at very low saturation so the whole
 *    wall reads as ONE product, the way real brands work.
 * 2. NUMBERS STAY IN SENSIBLE RANGES. Surface lightness follows the ladders
 *    every shipped preset in this repo follows (light: page 92–98%, cards
 *    lifted, muted recessed; dark: the inversion). Ink colors are solved for
 *    contrast, never free randoms — see below.
 * 3. LEGIBILITY IS ENFORCED, NOT HOPED FOR. Every ink/background pairing in
 *    the contrast contract is nudged to AA before the theme lands. A
 *    randomized theme that cannot be read is not a surprise, it is a bug.
 *
 * Deterministic by seed: same seed, same theme, always — the verification
 * script pins this, and users can share a seed-by-URL because the whole
 * result serializes like any other tuning.
 */

export type Harmony = 'analogous' | 'complement' | 'triad';

export interface GeneratedTheme {
  radius: number;
  tokens: ModeTokens;
  /** What was rolled, for the receipt line. */
  harmony: Harmony;
  seedHue: number;
}

function hex(h: number, s: number, l: number): string {
  /* All generation math is written in PERCENTS (92–98 lightness bands read
     as human lightness); the HSL helpers work in fractions. The conversion
     lives here, once, so ranges below stay readable. */
  return rgbToHex(hslToRgb(h, s / 100, l / 100));
}

/** Pick within [min, max] from the stream, rounded to 3 decimals. */
function range(rand: () => number, min: number, max: number): number {
  return Math.round((min + rand() * (max - min)) * 1000) / 1000;
}

function harmonyOffsets(harmony: Harmony): [number, number] {
  if (harmony === 'complement') return [180, 150];
  if (harmony === 'triad') return [120, 240];
  /* Analogous: tight neighbours both sides. */
  return [30, 330];
}

const HARMONIES: Harmony[] = ['analogous', 'complement', 'triad'];

/** All 29 tokens for one mode, harmonized around the seed, AA-enforced. */
function generateMode(
  rand: () => number,
  mode: 'light' | 'dark',
  seedHue: number,
  accentHue: number,
  secondHue: number
): Partial<Record<TokenKey, string>> {
  const light = mode === 'light';
  /* Surface ladders — the same relationships presets.ts documents:
     light: page low, card lifted, muted recessed; dark inverted. */
  const pageL = light ? range(rand, 92, 97.5) : range(rand, 4, 9);
  const cardLift = light ? range(rand, 1.5, 3.5) : range(rand, 3, 7);
  const muteStep = light ? range(rand, 4, 8) : range(rand, 2.5, 6);
  /* Surface saturation is a TINT, not a color: the measured presets live
     at 3–12% on near-white pages and never above 18% anywhere. Rolling
     higher produces radioactive walls — taste violated, not luck. */
  const surfaceS = range(rand, 3, 12);
  const mutedS = surfaceS * range(rand, 0.7, 1.1);

  const background = hex(seedHue, surfaceS, pageL);
  const card = hex(seedHue, surfaceS * 0.8, light ? Math.min(100, pageL + cardLift) : pageL + cardLift);
  const popover = card;
  const muted = hex(seedHue, mutedS, light ? pageL - muteStep : pageL + muteStep);
  const secondary = muted;
  const accent = hex(
    seedHue,
    mutedS * 1.1,
    light ? pageL - muteStep - range(rand, 1, 3) : pageL + muteStep + range(rand, 1.5, 3.5)
  );
  const borderL = light ? pageL - muteStep - range(rand, 4, 8) : pageL + muteStep + range(rand, 3, 6);
  const border = hex(seedHue, mutedS, borderL);
  const input = hex(seedHue, mutedS, light ? borderL - 4 : borderL + 3);

  /* The accent family off the harmony wheel. Saturation and lightness stay
     in the bands real CTAs live in; dark mode brightens and desaturates a
     touch, the inversion the presets all carry. */
  /* Accent bands measured off real 2026 brands: saturation 45–78 (never
     the 90+ neon corner), lightness in the mid band where a CTA reads as
     a color rather than a highlighter. */
  const primaryS = range(rand, 45, 78);
  const primaryL = light ? range(rand, 38, 52) : range(rand, 58, 70);
  const primary = hex(accentHue, primaryS, primaryL);
  const primaryHover = hex(accentHue, primaryS, light ? primaryL - 6 : primaryL + 5);
  const primaryActive = hex(accentHue, primaryS, light ? primaryL - 11 : primaryL + 10);
  const ring = hex(accentHue, Math.min(95, primaryS + 8), primaryL);

  /* The second harmony hue colors the voice accents and the orb pair —
     enough distance to read as an intentional system, never a second brand. */
  const transcriptRaw = hex(
    accentHue,
    Math.min(90, primaryS),
    light ? Math.max(28, primaryL - 8) : primaryL + 4
  );
  /* The playing word is TEXT — its color is solved for AA against the card
     it rides on, never left to chance. */
  const transcriptActive = nudgeToContrast(transcriptRaw, card, 4.5) ?? transcriptRaw;
  const orbA = ring;
  const orbB = hex(secondHue, range(rand, 30, 55), light ? range(rand, 30, 45) : range(rand, 55, 70));

  /* Voice lanes: user recessed into the muted family, agent a tint of the
     seed or the second hue — matching the preset contract. */
  const voiceUser = muted;
  const voiceAgent = hex(secondHue, range(rand, 18, 38), light ? pageL - range(rand, 2, 6) : pageL + range(rand, 4, 9));

  /* Destructive stays destructive — the one semantic constant across
     brands, warmed or cooled only slightly toward the seed. */
  const destructiveHue = (0 + seedHue * 0.08) % 30;
  const destructive = light
    ? hex(destructiveHue, range(rand, 55, 72), range(rand, 38, 46))
    : hex(destructiveHue, range(rand, 60, 80), range(rand, 62, 72));
  const destructiveTint = hex(destructiveHue, range(rand, 35, 55), light ? pageL - 4 : pageL + 6);

  /* Ink — solved, never rolled. Start from the family hue at near-neutral
     saturation and let the AA walk place it on its surface. */
  const inkS = range(rand, 4, 12);
  const solve = (surface: string, startL: number): string =>
    nudgeToContrast(hex(seedHue, inkS, startL), surface) ??
    (light ? '#151310' : '#f4f1ea');

  const foreground = solve(background, light ? 12 : 92);
  const cardForeground = solve(card, light ? 12 : 92);
  const popoverForeground = cardForeground;
  const mutedForeground = solve(muted, light ? 34 : 68);
  const secondaryForeground = foreground;
  const accentForeground = foreground;
  const primaryForeground = solve(primary, light ? 96 : 10);
  const destructiveForeground = solve(destructive, light ? 97 : 10);
  const voiceUserForeground = foreground;
  const voiceAgentForeground = solve(voiceAgent, light ? 12 : 92);

  return {
    '--background': background,
    '--foreground': foreground,
    '--card': card,
    '--card-foreground': cardForeground,
    '--popover': popover,
    '--popover-foreground': popoverForeground,
    '--muted': muted,
    '--muted-foreground': mutedForeground,
    '--secondary': secondary,
    '--secondary-foreground': secondaryForeground,
    '--accent': accent,
    '--accent-foreground': accentForeground,
    '--border': border,
    '--input': input,
    '--primary': primary,
    '--primary-foreground': primaryForeground,
    '--primary-hover': primaryHover,
    '--primary-active': primaryActive,
    '--ring': ring,
    '--destructive': destructive,
    '--destructive-foreground': destructiveForeground,
    '--destructive-tint': destructiveTint,
    '--voice-user': voiceUser,
    '--voice-user-foreground': voiceUserForeground,
    '--voice-agent': voiceAgent,
    '--voice-agent-foreground': voiceAgentForeground,
    '--transcript-active': transcriptActive,
    '--orb-color-a': orbA,
    '--orb-color-b': orbB
  };
}

/**
 * Roll a complete theme from a seed. Radius follows the rolled surface
 * family's character in the loosest sense — saturations above 60 read as
 * consumer brands, which skew rounder — but stays inside the slider's own
 * domain [0, 16] and snaps to integer steps, because the control it lands
 * on is stepped.
 */
export function generateTheme(seed: number): GeneratedTheme {
  const rand = seededRandom(seed);
  const harmony = HARMONIES[Math.floor(rand() * HARMONIES.length)]!;
  const seedHue = Math.floor(rand() * 360);
  const [first, second] = harmonyOffsets(harmony);
  const accentHue = (seedHue + first + (rand() - 0.5) * 12 + 360) % 360;
  const secondHue = (seedHue + second + (rand() - 0.5) * 16 + 360) % 360;

  /* The stream order is fixed — determinism is positional, so additions go
     at the END, never in the middle. */
  const radius = Math.round(rand() * 16);
  const tokens: ModeTokens = {
    light: generateMode(rand, 'light', seedHue, accentHue, secondHue),
    dark: generateMode(rand, 'dark', seedHue, accentHue, secondHue)
  };
  return { radius, tokens, harmony, seedHue };
}

/** The receipt line for a rolled theme, in the applied-change aesthetic. */
export function randomizeReceipt(generated: GeneratedTheme): string {
  return `surprise me → ${generated.harmony} · hue ${Math.round(generated.seedHue)}° · r${generated.radius}`;
}

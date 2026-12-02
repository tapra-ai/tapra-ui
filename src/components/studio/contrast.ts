/**
 * WCAG 2.x contrast math — exact, not approximate. The studio surfaces live
 * legibility per color row and offers a one-click auto-fix, so the math here
 * is user-facing truth: wrong luminance means wrong AA badges on the wall a
 * customer ships. Implemented straight from the spec:
 *
 *   sRGB channel → linear:  c/255 ≤ 0.04045 ? c/12.92 : ((c+0.055)/1.055)^2.4
 *   L = 0.2126·R + 0.7152·G + 0.0722·B
 *   ratio = (Llighter + 0.05) / (Ldarker + 0.05)
 *
 * Alpha is NOT part of WCAG's opaque-text model; where a token carries an
 * alpha channel (8-digit hex) the ratio is computed against the color
 * composited over the surface it actually sits on — the honest answer for
 * translucent ink, and documented as such wherever shown.
 */

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Parse `#rgb`, `#rrggbb` or `#rrggbbaa` (hash optional) into channels. */
export function parseHexColor(input: string): Rgba | null {
  const match = /^\s*#?([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\s*$/.exec(input);
  if (!match) return null;
  let hex = match[1]!.toLowerCase();
  if (hex.length === 3 || hex.length === 4) {
    hex = hex
      .split('')
      .map((digit) => digit + digit)
      .join('');
  }
  const value = parseInt(hex.slice(0, 6), 16);
  const alpha = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255, a: alpha };
}

/** Composite `fg` over `bg` (both clamped), standard source-over. */
export function compositeOver(fg: Rgba, bg: Rgba): Rgba {
  const alpha = fg.a + bg.a * (1 - fg.a);
  if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / alpha,
    g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / alpha,
    b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / alpha,
    a: alpha
  };
}

function linearize(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG 2.x relative luminance of an opaque color. */
export function relativeLuminance(color: Rgba): number {
  return (
    0.2126 * linearize(color.r) + 0.7152 * linearize(color.g) + 0.0722 * linearize(color.b)
  );
}

/**
 * The contrast ratio between ink and surface, WCAG 2.x. When the ink carries
 * alpha it is first composited over the surface — translucent text can never
 * exceed its composited legibility, so this is the strict honest figure.
 * Returns null when either color cannot be parsed.
 */
export function contrastRatio(inkHex: string, surfaceHex: string): number | null {
  const ink = parseHexColor(inkHex);
  const surface = parseHexColor(surfaceHex);
  if (!ink || !surface) return null;
  const effectiveInk = ink.a < 1 ? compositeOver(ink, { ...surface, a: 1 }) : ink;
  const l1 = relativeLuminance(effectiveInk);
  const l2 = relativeLuminance({ ...surface, a: 1 });
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export type ContrastGrade = 'AAA' | 'AA' | 'AA-large' | 'fail';

/** Normal-text grading: AA at 4.5, AAA at 7, large-text AA at 3 as a hint. */
export function contrastGrade(ratio: number): ContrastGrade {
  if (ratio >= 7) return 'AAA';
  if (ratio >= 4.5) return 'AA';
  if (ratio >= 3) return 'AA-large';
  return 'fail';
}

/* ------------------------------------------------------------------------ */
/*  HSL — the auto-fix needs a lightness axis that preserves hue and         */
/*  saturation, and HSL's L correlates monotonically enough with luminance   */
/*  for a binary search to converge.                                          */
/* ------------------------------------------------------------------------ */

export function rgbToHsl(color: Rgba): { h: number; s: number; l: number } {
  const r = color.r / 255;
  const g = color.g / 255;
  const b = color.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return { h, s, l };
}

export function hslToRgb(h: number, s: number, l: number, a = 1): Rgba {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
    a
  };
}

function hexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0');
}

export function rgbToHex(color: Rgba): string {
  const base = `#${hexByte(color.r)}${hexByte(color.g)}${hexByte(color.b)}`;
  return color.a < 1 ? `${base}${hexByte(color.a * 255)}` : base;
}

/**
 * Nudge an ink color to a contrast target against its surface, walking the
 * HSL lightness axis. The walk direction is honest: toward the pole (black
 * or white) that improves the ratio — a light ink on a light surface cannot
 * be fixed by darkening "a little"; it flips dark. Binary search then lands
 * the MINIMAL lightness change that passes, so the color keeps its identity
 * as far as physics allows. Hue and saturation are never touched. Alpha is
 * preserved through the walk (the ratio is computed composited, per
 * `contrastRatio`). Returns null when the input cannot be parsed; the
 * result may still miss the target when the surface itself is mid-luminance
 * (no ink reaches 4.5 against #808080's neighborhood) — the caller reads
 * the achieved ratio rather than assuming.
 */
export function nudgeToContrast(inkHex: string, surfaceHex: string, target = 4.5): string | null {
  const ink = parseHexColor(inkHex);
  const surface = parseHexColor(surfaceHex);
  if (!ink || !surface) return null;
  const current = contrastRatio(inkHex, surfaceHex);
  if (current !== null && current >= target) return inkHex;
  const hsl = rgbToHsl(ink);
  const opaqueSurface = rgbToHex({ ...surface, a: 1 });

  const ratioAt = (l: number): number => {
    const rgb = hslToRgb(hsl.h, hsl.s, l, ink.a);
    return contrastRatio(rgbToHex(rgb), opaqueSurface) ?? 1;
  };

  /* Probe both poles, pick the direction that helps. If neither does (a
     mid-luminance surface where even pure black/white struggle), the better
     pole still wins — closest possible. */
  const darkBest = ratioAt(0);
  const lightBest = ratioAt(1);
  const towardDark = darkBest >= lightBest;
  const [lo, hi] = towardDark ? [0, hsl.l] : [hsl.l, 1];
  const best = towardDark ? darkBest : lightBest;
  if (best < target) {
    /* Unreachable: land on the pole — maximal legibility physics allows. */
    return rgbToHex(hslToRgb(hsl.h, hsl.s, towardDark ? 0 : 1, ink.a));
  }
  /* Binary search inside [lo, hi] for the smallest movement that passes. */
  let low = lo;
  let high = hi;
  for (let i = 0; i < 28; i += 1) {
    const mid = (low + high) / 2;
    const ratio = ratioAt(mid);
    const passes = ratio >= target;
    if (towardDark) {
      /* Moving down improves: mid passes → look higher (less movement). */
      if (passes) low = mid;
      else high = mid;
    } else if (passes) high = mid;
    else low = mid;
  }
  const l = towardDark ? low : high;
  return rgbToHex(hslToRgb(hsl.h, hsl.s, l, ink.a));
}

/* ------------------------------------------------------------------------ */
/*  The pairing contract — which ink reads against which surface. Ordered    */
/*  for display; the surface half of each pair never carries its own badge,  */
/*  because legibility is the ink's job and the surface row would show the   */
/*  same number inverted. Alpha inks composite per the ratio contract.       */
/* ------------------------------------------------------------------------ */

export interface ContrastPair {
  /** The token whose legibility is graded. */
  ink: string;
  /** The surface it reads on. */
  surface: string;
  /** Short row hint, e.g. "on card". */
  hint: string;
}

export const CONTRAST_PAIRS: ContrastPair[] = [
  { ink: '--foreground', surface: '--background', hint: 'on background' },
  { ink: '--card-foreground', surface: '--card', hint: 'on card' },
  { ink: '--popover-foreground', surface: '--popover', hint: 'on popover' },
  { ink: '--muted-foreground', surface: '--muted', hint: 'on muted' },
  { ink: '--secondary-foreground', surface: '--secondary', hint: 'on secondary' },
  { ink: '--accent-foreground', surface: '--accent', hint: 'on accent' },
  { ink: '--primary-foreground', surface: '--primary', hint: 'on primary' },
  { ink: '--destructive-foreground', surface: '--destructive', hint: 'on destructive' },
  { ink: '--voice-user-foreground', surface: '--voice-user', hint: 'on user lane' },
  { ink: '--voice-agent-foreground', surface: '--voice-agent', hint: 'on agent lane' },
  { ink: '--transcript-active', surface: '--card', hint: 'on card' },
  { ink: '--ring', surface: '--background', hint: 'focus ring' }
];

/** All pairs whose grading involves this token — a row shows the WORST of
    its involvements, because one illegible pairing is one too many. */
export function pairsForToken(token: string): ContrastPair[] {
  return CONTRAST_PAIRS.filter((pair) => pair.ink === token);
}

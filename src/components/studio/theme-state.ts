/**
 * The studio theme state — a mutable store consumed through
 * `useSyncExternalStore`. One React state commit per edit gesture, and even
 * that commit touches only the control panel: the preview wall repaints from
 * CSS custom properties written straight onto the scope element, so editing
 * a color while six canvas loops run never re-renders a single component.
 */

/** Every token the studio exposes, in export order. */
export const TOKEN_KEYS = [
  '--background',
  '--foreground',
  '--card',
  '--muted',
  '--muted-foreground',
  '--border',
  '--primary',
  '--primary-foreground',
  '--ring',
  '--voice-user',
  '--voice-user-foreground',
  '--voice-agent',
  '--voice-agent-foreground',
  '--transcript-active',
  '--orb-color-a',
  '--orb-color-b'
] as const;

export type TokenKey = (typeof TOKEN_KEYS)[number];

export interface ModeTokens {
  light: Partial<Record<TokenKey, string>>;
  dark: Partial<Record<TokenKey, string>>;
}

export interface StudioTheme {
  /** null once the user diverges from every preset — the honest state. */
  preset: string | null;
  mode: 'light' | 'dark';
  /** Direction of the preview scope; media time inside components stays LTR. */
  dir: 'ltr' | 'rtl';
  /** Radius master in px; the scale below derives from it deterministically. */
  radius: number;
  colors: ModeTokens;
}

/**
 * The radius scale, written as explicit px values. Three mechanisms, mirroring
 * what each step means in a stock shadcn theme:
 *
 * - lg/md/sm DERIVE from the master in `@theme inline` — the writes mirror
 *   that exact arithmetic (clamped like calc() does) instead of overriding it,
 *   so a consumer who never installs the scale steps still gets the same radii.
 * - xs/xl/2xl/3xl/4xl are static steps of Tailwind v4's default scale; they
 *   only move when written by name, in stock proportions — at the 8px stock
 *   master a neutral theme renders identically to an untouched install.
 * - `--radius-lg` is never written: this theme defines lg as `--radius`
 *   itself, and in stock themes lg IS the master too.
 */
export const RADIUS_SCALE: Array<[token: string, multiplier: number]> = [
  ['--radius-xs', 0.25],
  ['--radius-xl', 1.5],
  ['--radius-2xl', 2],
  ['--radius-3xl', 3],
  ['--radius-4xl', 4]
];

/** Radius custom-property writes for one master value, in export order. */
export function radiusWrites(radius: number): Array<[string, string]> {
  const writes: Array<[string, string]> = [
    ['--radius', `${radius}px`],
    ['--radius-sm', `${Math.max(0, radius - 4)}px`],
    ['--radius-md', `${Math.max(0, radius - 2)}px`]
  ];
  for (const [token, multiplier] of RADIUS_SCALE) {
    writes.push([token, `${Math.round(radius * multiplier * 100) / 100}px`]);
  }
  return writes;
}

/** Below this radius, pill-shaped chrome flattens to the rectangular system. */
export const FLATTEN_THRESHOLD = 2;

export function flatteningEngaged(radius: number): boolean {
  return radius <= FLATTEN_THRESHOLD;
}

/**
 * The canonical shape table — the pill/thumb/fixed-radius chrome of every
 * shipped component, exactly mirroring the tapra-rectangular preset's
 * targeting in globals.css. Each entry carries its neutral (unflattened)
 * radius because scoped theming must answer in both directions: the global
 * preset flattens these slots at `:root`, so a scope whose theme rounds up
 * needs the inverse rules to win them back. The keep-list is never in this
 * table — intrinsically circular elements (the orb disc, avatars, voice
 * audition discs, speaker initials, tiny status dots) stay circular in every
 * theme by decree.
 */
export interface ShapeEntry {
  /** Selector relative to the theme root — single quotes, as written in globals.css. */
  selector: string;
  /** The shape when the theme is not flat: full pill, or its fixed/derived radius. */
  restore: string;
}

export const SHAPE_ENTRIES: ShapeEntry[] = [
  { selector: `[data-slot='badge']`, restore: '9999px' },
  { selector: `[data-slot='scroll-area-thumb']`, restore: '9999px' },
  { selector: `[data-slot='scrub-bar-track']`, restore: '9999px' },
  { selector: `[data-slot='scrub-bar-rail']`, restore: '9999px' },
  { selector: `[data-slot='scrub-bar-progress']`, restore: '9999px' },
  { selector: `[data-slot='scrub-bar-buffered']`, restore: '9999px' },
  { selector: `[data-slot='scrub-bar-thumb']`, restore: '9999px' },
  { selector: `[data-slot='slider-track']`, restore: '9999px' },
  { selector: `[data-slot='slider-thumb']`, restore: '9999px' },
  { selector: `[data-slot='conversation-scroll-button'] [data-slot='button']`, restore: '9999px' },
  { selector: `[data-slot='transcript-turn-lane']`, restore: '9999px' },
  { selector: `[data-slot='transcript-speaker-chip']`, restore: '9999px' },
  { selector: `[data-slot='transcript-follow']`, restore: '9999px' },
  { selector: `[data-slot='emotion-tag-editor-insert']`, restore: '9999px' },
  { selector: `[data-slot='emotion-tag-editor-tag']`, restore: '9999px' },
  { selector: `[data-slot='mic-selector-meter']`, restore: '9999px' },
  { selector: `[data-slot='mic-selector-meter-clip']`, restore: '9999px' },
  { selector: `[data-slot='mic-selector-meter-fill']`, restore: '9999px' },
  { selector: `[data-slot='mic-selector-meter-peak']`, restore: '9999px' },
  { selector: `[data-slot='audio-player-button']`, restore: '9999px' },
  { selector: `[data-slot='audio-player-spinner']`, restore: '9999px' },
  { selector: `[data-slot='voice-picker-check']`, restore: '9999px' },
  { selector: `[data-slot='voice-picker-skeleton-line']`, restore: '9999px' },
  { selector: `[data-slot='speech-input-level'] > span`, restore: '9999px' },
  { selector: `[data-slot='voice-picker-eq'] > span`, restore: '9999px' },
  /* Fixed-pixel and token-derived radii the preset flattens by name. */
  { selector: `[data-slot='speech-input-stop-glyph']`, restore: '2px' },
  { selector: `[data-slot='response'] code`, restore: 'calc(var(--radius, 0.5rem) - 2px)' },
  { selector: `[data-slot='response'] a`, restore: '2px' },
  { selector: `[data-slot='response'] [data-streamdown='link']`, restore: '2px' },
  { selector: `[data-streamdown='code-block']`, restore: 'calc(var(--radius, 0.5rem) + 4px)' },
  {
    selector: `[data-streamdown='code-block-body']`,
    restore: 'calc(var(--radius, 0.5rem) - 2px)'
  },
  {
    selector: `[data-streamdown='code-block-actions']`,
    restore: 'calc(var(--radius, 0.5rem) - 2px)'
  },
  { selector: `[data-streamdown='code-block-actions'] button`, restore: '4px' },
  { selector: `[data-streamdown='table-wrapper']`, restore: 'calc(var(--radius, 0.5rem) + 4px)' },
  {
    selector: `[data-streamdown='table-wrapper'] > div:last-child`,
    restore: 'calc(var(--radius, 0.5rem) - 2px)'
  }
];

function scopedSelector(root: string | null, selector: string): string {
  return root ? `${root} ${selector}` : `:root ${selector}`;
}

/**
 * The flattening block: pill- and thumb-shaped chrome squares with the
 * surfaces. Scoped to any root — `#studio-preview-scope` live, `:root` in the
 * consumer paste. No `!important`: unlayered author CSS beats layered
 * utilities, and the root prefix lifts the selectors above component-colocated
 * style blocks — the same specificity logic as the canonical preset.
 */
export function flatteningCss(root: string | null): string {
  const targets = SHAPE_ENTRIES.map((entry) => scopedSelector(root, entry.selector));
  return [
    `/* Radius ~0 — the rectangular system: pill- and thumb-shaped chrome`,
    `   flattens with the surfaces. Intrinsically circular elements (the orb`,
    `   disc, avatars, audition discs, status dots) keep rounded-full by decree. */`,
    `${targets.join(',\n')} {`,
    `  border-radius: 0;`,
    `}`
  ].join('\n');
}

/**
 * The inverse half, needed only because the docs app's own globals.css IS a
 * rectangular preset that flattens these slots at `:root` — a scope-themed
 * surface must win the shapes back when its radius rounds up. Higher
 * specificity than the global preset (an id root outranks `:root`); consumers
 * pasting into a stock shadcn theme never need this block, which is why the
 * export omits it.
 */
export function restoreCss(root: string): string {
  return [
    `/* Inverse of the rectangular preset: this scope rounds up, so pill and`,
    `   thumb shapes are won back from the page-wide flattening. */`,
    ...SHAPE_ENTRIES.map(
      (entry) => `${scopedSelector(root, entry.selector)} {\n  border-radius: ${entry.restore};\n}`
    )
  ].join('\n');
}

/** Normalize user hex input: accepts 3/6 digits with or without '#'. */
export function normalizeHex(input: string): string | null {
  const match = /^\s*#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\s*$/.exec(input);
  if (!match) return null;
  let hex = match[1]!.toLowerCase();
  if (hex.length === 3) {
    hex = hex
      .split('')
      .map((digit) => digit + digit)
      .join('');
  }
  return `#${hex}`;
}

/* ------------------------------------------------------------------------ */
/*  The store                                                                */
/* ------------------------------------------------------------------------ */

let state: StudioTheme;
const listeners = new Set<() => void>();
const themeWriters = new Set<(theme: StudioTheme) => void>();

function commit(next: StudioTheme) {
  state = next;
  for (const write of themeWriters) write(state);
  for (const listener of listeners) listener();
}

export function initStudioTheme(initial: StudioTheme) {
  state = initial;
}

export function subscribeStudioTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getStudioTheme(): StudioTheme {
  return state;
}

/**
 * Register an imperative theme writer — the mechanism that makes repaint
 * free of React. The studio scope subscribes once on mount and writes every
 * committed token onto its own element's style; unmount removes the writer.
 */
export function registerThemeWriter(writer: (theme: StudioTheme) => void): () => void {
  themeWriters.add(writer);
  return () => themeWriters.delete(writer);
}

export function setColor(token: TokenKey, value: string) {
  const current = getStudioTheme();
  commit({
    ...current,
    preset: null,
    colors: {
      ...current.colors,
      [current.mode]: { ...current.colors[current.mode], [token]: value }
    }
  });
}

export function setRadius(radius: number) {
  const current = getStudioTheme();
  commit({ ...current, preset: null, radius });
}

export function setMode(mode: StudioTheme['mode']) {
  const current = getStudioTheme();
  if (current.mode === mode) return;
  commit({ ...current, mode });
}

export function setDir(dir: StudioTheme['dir']) {
  const current = getStudioTheme();
  if (current.dir === dir) return;
  commit({ ...current, dir });
}

export function applyPreset(name: string, radius: number, colors: ModeTokens) {
  const current = getStudioTheme();
  commit({
    ...current,
    preset: name,
    radius,
    colors: {
      light: { ...colors.light },
      dark: { ...colors.dark }
    }
  });
}

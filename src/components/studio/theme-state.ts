/**
 * The studio theme state — a mutable store consumed through
 * `useSyncExternalStore`. One React state commit per edit gesture, and even
 * that commit touches only the control panel: the preview wall repaints from
 * CSS custom properties written straight onto the scope element, so editing
 * a color while six canvas loops run never re-renders a single component.
 *
 * Three systems live here because they share one truth:
 *
 * - THE BASE: the last-applied preset's complete snapshot. Every dirty dot,
 *   every per-control revert and the "N changes" ledger diffs against it —
 *   and it survives URL round-trips because the preset id serializes with
 *   the link. Libraries.dev tracks nothing: their reset is nuclear and their
 *   user cannot tell what they changed.
 * - THE HISTORY: undo/redo with gesture coalescing. A drag writes dozens of
 *   intermediate values but lands as ONE step whose receipt reads
 *   "radius 8 → 0" — from-value at gesture start, to-value at gesture end.
 *   Mode and direction are viewpoint, not content: they never enter the
 *   history, so undoing an edit never yanks the wall out of dark mode.
 * - URL application: a pasted link becomes one undoable step, so exploring
 *   a shared tuning never destroys the work it replaced.
 */

/** Every token the studio exposes, in export order. This is the COMPLETE
    contract the registry components consume — audited against the source:
    surfaces, accents, brand (including the hover/active extensions Tapra's
    button contract adds), destructive, the voice layer, orb. A preset that
    cannot reach all of these leaks the host theme into the preview — the
    limestone input borders that betrayed the first Libraries attempt. */
export const TOKEN_KEYS = [
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--popover',
  '--popover-foreground',
  '--muted',
  '--muted-foreground',
  '--secondary',
  '--secondary-foreground',
  '--accent',
  '--accent-foreground',
  '--border',
  '--input',
  '--primary',
  '--primary-foreground',
  '--primary-hover',
  '--primary-active',
  '--ring',
  '--destructive',
  '--destructive-foreground',
  '--destructive-tint',
  '--voice-user',
  '--voice-user-foreground',
  '--voice-agent',
  '--voice-agent-foreground',
  '--transcript-active',
  '--orb-color-a',
  '--orb-color-b'
] as const;

export type TokenKey = (typeof TOKEN_KEYS)[number];

/**
 * The elevation layer — the second authored-CSS system, sibling to the shape
 * system, born of an honest discovery: Tailwind v4 compiles shadow utilities
 * to static values inside `--tw-shadow`, a registered `@property` with
 * `inherits: false`. Overriding `--shadow-xs` on a theme scope changes
 * NOTHING (verified live in Chromium) — so shadows cannot ride the token
 * ladder the way colors and radii do. A preset that wants the layered soft
 * depth of a libraries.dev or a Linear needs elevation written as scoped
 * rules against the data-slot surface contract — exactly the mechanism the
 * rectangular preset already uses for pill flattening.
 *
 * Two roles, mirroring how product surfaces actually ship:
 * - `--shadow-card`: content cards on the page surface.
 * - `--shadow-overlay`: floating chrome — popovers, pickers, dropdowns.
 *
 * A preset WITHOUT elevation declares nothing: stock component shadows stand
 * (the shadcn default), which is what the docs site's own look does. The
 * flat-versus-elevated decision is the preset's, never the component's.
 */
export interface Elevation {
  card: string;
  overlay: string;
}

export interface ModeElevation {
  light?: Elevation;
  dark?: Elevation;
}

/** Every surface the elevation layer reaches, in export order. Cards are
    content surfaces (they may shadow); content stays hairline-flat only in
    flat presets. Overlays float in every theme — the calibration question is
    how warm/deep, never whether. */
export const ELEVATION_CARD_SLOTS = ['card'] as const;

export const ELEVATION_OVERLAY_SLOTS = [
  'select-content',
  'mic-selector-content',
  'voice-picker-content'
] as const;

function scopedSelector(root: string | null, selector: string): string {
  return root ? `${root} ${selector}` : `:root ${selector}`;
}

/**
 * The elevation block for one mode, or the empty string when the preset is
 * flat. `dark` selects on `.dark` in export and on the scope's own class in
 * the studio: `#scope.dark` for live preview, `:root.dark` for consumer paste.
 * Shadows ship inside the rules rather than as custom properties because the
 * values are theme constants — a var indirection would pretend a tunability
 * the utility layer cannot honor anyway.
 */
export function elevationCss(
  root: string | null,
  elevation: Elevation | undefined,
  mode: 'light' | 'dark'
): string {
  if (!elevation) return '';
  const modeRoot = mode === 'dark' ? (root ? `${root}.dark` : ':root.dark') : root;
  const cardTargets = ELEVATION_CARD_SLOTS.map((slot) =>
    scopedSelector(modeRoot, `[data-slot='${slot}']`)
  );
  const overlayTargets = ELEVATION_OVERLAY_SLOTS.map((slot) =>
    scopedSelector(modeRoot, `[data-slot='${slot}']`)
  );
  return [
    `/* Elevation — the shadow layer tokens cannot reach. Tailwind v4 compiles`,
    `   shadow utilities to static --tw-shadow values (inherits: false), so a`,
    `   theme scope cannot retune them; the layered depth below is written as`,
    `   authored CSS against the same data-slot contract the radius preset uses.`,
    `   Borders are declared structural elsewhere, so on elevated surfaces they`,
    `   step back to transparent — the shadow's ring layer carries the edge and`,
    `   the two never double. */`,
    `${cardTargets.join(',\n')} {`,
    `  border-color: transparent;`,
    `  box-shadow: ${elevation.card};`,
    `}`,
    `${overlayTargets.join(',\n')} {`,
    `  border-color: transparent;`,
    `  box-shadow: ${elevation.overlay};`,
    `}`
  ].join('\n');
}

/**
 * The complete surface-system stylesheet for one theme state — the elevation
 * layer in both modes. Shape flattening is NOT part of this composition
 * anymore: the docs app's flattening is radius-scoped through the
 * `data-radius` attribute contract (globals.css), so the scope's own
 * `data-radius` value IS the entire shape decision — no inverse rules, no
 * scoped re-assertion of natural shapes. This is the exact text the studio
 * scope carries live AND what the export block appends — one composition,
 * so the wall never lies about what ships.
 */
export function surfaceSystemCss(
  root: string | null,
  elevation: ModeElevation | null | undefined
): string {
  const blocks: string[] = [];
  if (elevation) {
    const light = elevationCss(root, elevation.light, 'light');
    const dark = elevationCss(root, elevation.dark, 'dark');
    if (light) blocks.push(light);
    if (dark) blocks.push(dark);
  }
  return blocks.filter(Boolean).join('\n\n');
}

export interface ModeTokens {
  light: Partial<Record<TokenKey, string>>;
  dark: Partial<Record<TokenKey, string>>;
}

/** The tunable truth — everything undo, dirty-tracking, URL and export
    share. Mode and direction are deliberately absent: they are the
    viewpoint the tuning is judged through, not part of it. */
export interface Tunable {
  /** The id of the preset this tuning started from, null once the base is
      custom (randomize) — dirty tracking hides when there is no base. */
  preset: string | null;
  /** True once any control diverges from the base. */
  edited: boolean;
  radius: number;
  colors: ModeTokens;
  elevation: ModeElevation | null;
}

/** The complete reference state a preset application leaves behind — what
    dirty dots diff against and reverts restore. */
export interface BaseSnapshot {
  preset: string | null;
  radius: number;
  colors: ModeTokens;
  elevation: ModeElevation | null;
}

export interface StudioTheme extends Tunable {
  mode: 'light' | 'dark';
  /** Direction of the preview scope; media time inside components stays LTR. */
  dir: 'ltr' | 'rtl';
  /** The base snapshot, or null when the tuning is base-less (randomize). */
  base: BaseSnapshot | null;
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
 * targeting in globals.css. It exists for the EXPORT: a consumer's paste of
 * a radius-zero theme needs the same radius-scoped flattening rules the docs
 * app carries, generated from one list of selectors so export and docs can
 * never drift. The natural shapes of these parts are NOT restated here —
 * that duplication was the old restore-inverse mechanism, deleted when the
 * attribute gate made it obsolete: a scope that opts out of flattening
 * simply lets the components' own classes stand. The keep-list is never in
 * this table — intrinsically circular elements (the orb disc, avatars, voice
 * audition discs, speaker initials, tiny status dots) stay circular in every
 * theme by decree.
 */
export const SHAPE_SELECTORS: string[] = [
  `[data-slot='badge']`,
  `[data-slot='scroll-area-thumb']`,
  `[data-slot='scrub-bar-track']`,
  `[data-slot='scrub-bar-rail']`,
  `[data-slot='scrub-bar-progress']`,
  `[data-slot='scrub-bar-buffered']`,
  `[data-slot='scrub-bar-thumb']`,
  `[data-slot='slider-track']`,
  `[data-slot='slider-thumb']`,
  `[data-slot='conversation-scroll-button'] [data-slot='button']`,
  `[data-slot='transcript-turn-lane']`,
  `[data-slot='transcript-speaker-chip']`,
  `[data-slot='transcript-follow']`,
  `[data-slot='emotion-tag-editor-insert']`,
  `[data-slot='emotion-tag-editor-tag']`,
  `[data-slot='mic-selector-meter']`,
  `[data-slot='mic-selector-meter-clip']`,
  `[data-slot='mic-selector-meter-fill']`,
  `[data-slot='mic-selector-meter-peak']`,
  `[data-slot='audio-player-button']`,
  `[data-slot='audio-player-spinner']`,
  `[data-slot='voice-picker-check']`,
  `[data-slot='voice-picker-skeleton-line']`,
  `[data-slot='speech-input-level'] > span`,
  `[data-slot='voice-picker-eq'] > span`,
  /* Fixed-pixel and token-derived radii the preset flattens by name. */
  `[data-slot='speech-input-stop-glyph']`,
  `[data-slot='response'] code`,
  `[data-slot='response'] a`,
  `[data-slot='response'] [data-streamdown='link']`,
  `[data-streamdown='code-block']`,
  `[data-streamdown='code-block-body']`,
  `[data-streamdown='code-block-actions']`,
  `[data-streamdown='code-block-actions'] button`,
  `[data-streamdown='table-wrapper']`,
  `[data-streamdown='table-wrapper'] > div:last-child`,
  `[data-streamdown='table-wrapper'] .absolute`
];

/** Rows whose flattening lands on a pseudo-element of the target rather
    than the target itself — keyed by chain, valued by the pseudo suffix. */
const PSEUDO_ROWS: Record<string, string> = {
  "[data-slot='conversation-bar-input']": '::-webkit-scrollbar-thumb'
};

/** The final compound of a selector chain — the element the radius actually
    lands on, which is what the nearest-carrier guard must test. Splits on
    combinators only: pseudo-classes and pseudo-elements stay attached to
    their compound (`div:last-child` stays whole). */
function finalTarget(chain: string): string {
  const parts = chain
    .split(/\s*[\s>+~]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts[parts.length - 1] ?? chain;
}

/**
 * One radius-scoped selector: the target inside a `[data-radius='0']`
 * subtree, guarded against non-zero re-declaration. The guard encodes
 * nearest-carrier logic in pure selectors — a target with ANY ancestor
 * carrying a non-zero data-radius opts out of flattening, which is what
 * lets a rounded scope (the studio wall, a consumer's exception surface)
 * live inside a flat page with no inverse rules. The shape CSS cannot
 * express is the inverse alternation (flat inside rounded inside flat) —
 * documented in the preset block, never built in practice.
 */
function scopedShapeSelector(chain: string): string {
  const target = finalTarget(chain);
  return `[data-radius='0'] ${chain}:not([data-radius]:not([data-radius='0']) ${target})`;
}

/**
 * The flattening block: pill- and thumb-shaped chrome squares with the
 * surfaces, radius-scoped — byte-for-byte the same mechanism the docs app's
 * own preset carries in globals.css, so the paste behaves exactly like the
 * wall. The `[data-radius='0']` carrier governs: consumers put it on their
 * `<html>` element for the flat site-wide default (the copy-prompt says so
 * in the same paste), and any subtree opts out by re-declaring the
 * attribute non-zero. No `!important`: unlayered author CSS beats layered
 * utilities, and the attribute prefix lifts the selectors above
 * component-colocated style blocks.
 */
export function flatteningCss(): string {
  const targets = SHAPE_SELECTORS.map((selector) => scopedShapeSelector(selector));
  /* Pseudo-element rows: the guard belongs on the originating element, the
     pseudo attaches after it. */
  for (const [chain, pseudo] of Object.entries(PSEUDO_ROWS)) {
    const target = finalTarget(chain);
    targets.push(
      `[data-radius='0'] ${chain}:not([data-radius]:not([data-radius='0']) ${target})${pseudo}`
    );
  }
  return [
    `/* Radius ~0 — the rectangular system: pill- and thumb-shaped chrome`,
    `   flattens with the surfaces, radius-scoped. The [data-radius='0']`,
    `   carrier governs: put it on your <html> for a flat site, re-declare it`,
    `   non-zero on any subtree to keep natural shapes there. Intrinsically`,
    `   circular elements (the orb disc, avatars, audition discs, status`,
    `   dots) keep rounded-full by decree. */`,
    `${targets.join(',\n')} {`,
    `  border-radius: 0;`,
    `}`
  ].join('\n');
}

/** Normalize user hex input: accepts 3/4/6/8 digits with or without '#'.
    Eight digits carry the alpha channel — the picker's alpha strip writes
    them, and everything downstream (contrast math, export) already knows
    how to composite them. */
export function normalizeHex(input: string): string | null {
  const match = /^\s*#?([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\s*$/.exec(input);
  if (!match) return null;
  let hex = match[1]!.toLowerCase();
  if (hex.length === 3 || hex.length === 4) {
    hex = hex
      .split('')
      .map((digit) => digit + digit)
      .join('');
  }
  return `#${hex}`;
}

/* ------------------------------------------------------------------------ */
/*  Diffing — the vocabulary every receipt line, dirty dot and ledger        */
/*  shares. Values are display-ready strings, because a receipt is text.     */
/* ------------------------------------------------------------------------ */

export interface DiffLine {
  /** Stable control identity: 'radius', a token key, or 'theme' for batch. */
  key: string;
  label: string;
  from: string;
  to: string;
}

function shortHex(value: string | undefined): string {
  if (!value) return '—';
  return value.toLowerCase();
}

/** Diff two tunables into receipt lines, in stable order: radius first,
    then colors in the token contract's own order. Colors diff per mode —
    a light-side write never masks as a dark-side change. */
export function diffTunables(
  mode: 'light' | 'dark',
  from: Pick<Tunable, 'radius' | 'colors'>,
  to: Pick<Tunable, 'radius' | 'colors'>
): DiffLine[] {
  const lines: DiffLine[] = [];
  if (from.radius !== to.radius) {
    lines.push({
      key: 'radius',
      label: 'radius',
      from: `${from.radius}`,
      to: `${to.radius}`
    });
  }
  for (const key of TOKEN_KEYS) {
    for (const side of [mode] as const) {
      const before = from.colors[side][key];
      const after = to.colors[side][key];
      if (before !== after) {
        lines.push({
          key: `${key}:${side}`,
          label: key.replace(/^--/, ''),
          from: shortHex(before),
          to: shortHex(after)
        });
      }
    }
  }
  return lines;
}

/** Dirty comparison against the base: which controls diverge, per the
    current mode. The color half compares ONLY the mode being tuned —
    dirty-tracking follows the tuned side exactly like per-theme preset
    values do. */
export function dirtyControls(
  theme: StudioTheme
): { radius: boolean; colors: Map<TokenKey, { from: string; to: string }>; count: number } | null {
  const base = theme.base;
  if (!base) return null;
  const colors = new Map<TokenKey, { from: string; to: string }>();
  for (const key of TOKEN_KEYS) {
    const before = base.colors[theme.mode][key];
    const after = theme.colors[theme.mode][key];
    if (before !== after) colors.set(key, { from: before ?? '—', to: after ?? '—' });
  }
  const radius = base.radius !== theme.radius;
  return { radius, colors, count: colors.size + (radius ? 1 : 0) };
}

/* ------------------------------------------------------------------------ */
/*  The store                                                                */
/* ------------------------------------------------------------------------ */

let state: StudioTheme;
const listeners = new Set<() => void>();
const themeWriters = new Set<(theme: StudioTheme, preview?: Array<[string, string]>) => void>();

function emit() {
  for (const write of themeWriters) write(state);
  for (const listener of listeners) listener();
}

/* ------------------------------------------------------------------------ */
/*  History — undo/redo over the tunable truth.                              */
/*                                                                            */
/*  Gesture coalescing: a commit whose key matches the tip's within the      */
/*  window EXTENDS the tip instead of stacking — the receipt keeps the       */
/*  gesture's original from-value and rewrites its to-value, so a 60-event   */
/*  drag reads as one honest line. New gestures truncate the redo tail,      */
/*  the standard linear-history contract.                                    */
/* ------------------------------------------------------------------------ */

export interface HistoryEntry {
  id: number;
  label: string;
  diffs: DiffLine[];
  tunable: Tunable & { base: BaseSnapshot | null };
  /** The coalescing key: 'color:--primary:light', 'radius', 'preset:x'… */
  key: string;
}

interface HistoryShape {
  entries: HistoryEntry[];
  index: number;
}

let historyEntries: HistoryEntry[] = [];
let historyIndex = -1;
let nextEntryId = 1;
let lastCommitAt = 0;
const COALESCE_MS = 1100;

let historySnapshot: HistoryShape = { entries: [], index: -1 };
let historyRevision = 0;

function refreshHistorySnapshot() {
  historyRevision += 1;
  historySnapshot = { entries: historyEntries, index: historyIndex };
}

/** A monotonic revision of the history — the primitive useSyncExternalStore
    can compare. Bumps on pushes, coalesces, undos, redos and jumps. */
export function getHistoryRevision(): number {
  return historyRevision;
}

export function getStudioHistory(): HistoryShape {
  return historySnapshot;
}

function tunableOf(theme: StudioTheme): Tunable & { base: BaseSnapshot | null } {
  return {
    preset: theme.preset,
    edited: theme.edited,
    radius: theme.radius,
    colors: {
      light: { ...theme.colors.light },
      dark: { ...theme.colors.dark }
    },
    elevation: theme.elevation ? JSON.parse(JSON.stringify(theme.elevation)) : null,
    base: theme.base
      ? {
          preset: theme.base.preset,
          radius: theme.base.radius,
          colors: {
            light: { ...theme.base.colors.light },
            dark: { ...theme.base.colors.dark }
          },
          elevation: theme.base.elevation ? JSON.parse(JSON.stringify(theme.base.elevation)) : null
        }
      : null
  };
}

function diffsFor(previous: (Tunable & { base: BaseSnapshot | null }) | null, next: StudioTheme): DiffLine[] {
  if (!previous) return [];
  return diffTunables(next.mode, previous, next);
}

function pushHistory(
  key: string,
  label: string,
  next: StudioTheme,
  coalesce: boolean
) {
  const now = Date.now();
  const tunable = tunableOf(next);
  const tip = historyEntries[historyIndex];
  if (
    coalesce &&
    tip &&
    tip.key === key &&
    historyIndex === historyEntries.length - 1 &&
    now - lastCommitAt < COALESCE_MS
  ) {
    /* Extend the gesture: same from, new to. The predecessor at index 0 is
       the seeded start — never null — so first-gesture receipts get real
       from-values too. */
    tip.tunable = tunable;
    tip.diffs = diffsFor(historyEntries[historyIndex - 1]?.tunable ?? null, next);
    if (tip.diffs.length) {
      const joined = tip.diffs
        .slice(0, 2)
        .map((line) => `${line.label} ${line.from} → ${line.to}`)
        .join(' · ');
      tip.label = tip.diffs.length > 2 ? `${joined} +${tip.diffs.length - 2}` : joined;
    }
  } else {
    const previous = historyEntries[historyIndex]?.tunable ?? null;
    const diffs = diffsFor(previous, next);
    const joined = diffs
      .slice(0, 2)
      .map((line) => `${line.label} ${line.from} → ${line.to}`)
      .join(' · ');
    const entry: HistoryEntry = {
      id: nextEntryId,
      label: label || (diffs.length ? (diffs.length > 2 ? `${joined} +${diffs.length - 2}` : joined) : 'edit'),
      diffs,
      tunable,
      key
    };
    nextEntryId += 1;
    historyEntries = historyEntries.slice(0, historyIndex + 1);
    historyEntries.push(entry);
    /* History is bounded — 200 gestures is far past useful undo, and every
       entry carries two complete token tables. */
    if (historyEntries.length > 200) historyEntries.shift();
    historyIndex = historyEntries.length - 1;
  }
  lastCommitAt = now;
  refreshHistorySnapshot();
}

function commit(
  next: StudioTheme,
  options: { key: string; label?: string; coalesce?: boolean; history?: boolean } = {
    key: 'edit'
  }
) {
  state = next;
  if (options.history !== false) {
    pushHistory(options.key, options.label ?? '', next, options.coalesce ?? false);
  }
  emit();
}

/** Seed the very first entry — index 0 is the mount state, the floor undo
    can never cross. */
function seedHistory(theme: StudioTheme) {
  if (historyEntries.length) return;
  historyEntries = [
    {
      id: nextEntryId,
      label: 'start',
      diffs: [],
      tunable: tunableOf(theme),
      key: 'start'
    }
  ];
  nextEntryId += 1;
  historyIndex = 0;
  refreshHistorySnapshot();
}

export function initStudioTheme(initial: StudioTheme) {
  state = initial;
  seedHistory(initial);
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
 * Fires once at registration with the CURRENT state: the initial commit
 * happened at module init, before any element existed to write to — without
 * the replay, a first-mount scope inherits the page theme until the user
 * touches a control, which is exactly wrong for a scope preset that starts
 * non-Tapra.
 */
export function registerThemeWriter(
  writer: (theme: StudioTheme, preview?: Array<[string, string]>) => void
): () => void {
  themeWriters.add(writer);
  if (state) writer(state);
  return () => themeWriters.delete(writer);
}

/**
 * The preview channel — live visual feedback during a drag WITHOUT the
 * React commit. A slider or picker gesture writes through the same writers
 * the commit path uses, so the wall tracks the pointer frame-perfectly;
 * the one real commit lands at gesture end (re-writing the same values is
 * a DOM no-op) — the scrub-bar contract applied to theme editing. React
 * state, history and the URL are untouched by previews: they only ever see
 * the committed truth.
 */
export function previewWrites(writes: Array<[string, string]>) {
  for (const write of themeWriters) {
    write(state, writes);
  }
}

/** The base snapshot a full preset application leaves behind. */
function baseSnapshot(
  preset: string | null,
  radius: number,
  colors: ModeTokens,
  elevation: ModeElevation | null
): BaseSnapshot {
  return {
    preset,
    radius,
    colors: {
      light: { ...colors.light },
      dark: { ...colors.dark }
    },
    elevation: elevation ? JSON.parse(JSON.stringify(elevation)) : null
  };
}

function colorKey(token: TokenKey, mode: 'light' | 'dark'): string {
  return `color:${token}:${mode}`;
}

export function setColor(token: TokenKey, value: string) {
  const current = getStudioTheme();
  const normalized = normalizeHex(value) ?? value;
  if (current.colors[current.mode][token] === normalized) return;
  commit(
    {
      ...current,
      edited: true,
      colors: {
        ...current.colors,
        [current.mode]: { ...current.colors[current.mode], [token]: normalized }
      }
    },
    { key: colorKey(token, current.mode), coalesce: true }
  );
}

/** A batch color write that lands as ONE history step — contrast auto-fix,
    preset application, randomize. */
export function setColors(
  mode: 'light' | 'dark',
  writes: Partial<Record<TokenKey, string>>,
  key: string,
  label: string
) {
  const current = getStudioTheme();
  commit(
    {
      ...current,
      edited: true,
      colors: {
        ...current.colors,
        [mode]: { ...current.colors[mode], ...writes }
      }
    },
    { key, label }
  );
}

export function setRadius(radius: number) {
  const current = getStudioTheme();
  if (current.radius === radius) return;
  commit(
    { ...current, edited: true, radius },
    { key: 'radius', coalesce: true }
  );
}

export function setMode(mode: StudioTheme['mode']) {
  const current = getStudioTheme();
  if (current.mode === mode) return;
  /* Viewpoint, not content: no history entry — undo never yanks the wall
     out of the mode the user is judging. */
  state = { ...current, mode };
  emit();
}

export function setDir(dir: StudioTheme['dir']) {
  const current = getStudioTheme();
  if (current.dir === dir) return;
  state = { ...current, dir };
  emit();
}

export function applyPreset(
  name: string,
  radius: number,
  colors: ModeTokens,
  elevation: ModeElevation | null = null
) {
  const current = getStudioTheme();
  commit(
    {
      ...current,
      preset: name,
      edited: false,
      radius,
      elevation,
      colors: {
        light: { ...colors.light },
        dark: { ...colors.dark }
      },
      base: baseSnapshot(name, radius, colors, elevation)
    },
    { key: `preset:${name}`, label: `preset → ${name}` }
  );
}

/**
 * Revert one control to its base value — the dirty dot's click. Lands as a
 * single undoable step keyed like the control's own edits, so a revert
 * followed by re-editing coalesces naturally.
 */
export function revertControl(control: 'radius' | TokenKey) {
  const current = getStudioTheme();
  const base = current.base;
  if (!base) return;
  if (control === 'radius') {
    if (current.radius === base.radius) return;
    commit(
      { ...current, edited: true, radius: base.radius },
      { key: 'radius', label: `radius ${current.radius} → ${base.radius}` }
    );
    return;
  }
  const value = base.colors[current.mode][control];
  if (!value || current.colors[current.mode][control] === value) return;
  commit(
    {
      ...current,
      edited: true,
      colors: {
        ...current.colors,
        [current.mode]: { ...current.colors[current.mode], [control]: value }
      }
    },
    {
      key: colorKey(control, current.mode),
      label: `${control.replace(/^--/, '')} → ${value}`
    }
  );
}

/** Restore the complete base — the honest reset, undoable like everything
    else. When nothing diverges this is a no-op. */
export function revertAll() {
  const current = getStudioTheme();
  const base = current.base;
  if (!base) return;
  const dirty = dirtyControls(current);
  if (!dirty || dirty.count === 0) return;
  commit(
    {
      ...current,
      preset: base.preset,
      edited: false,
      radius: base.radius,
      elevation: base.elevation ? JSON.parse(JSON.stringify(base.elevation)) : null,
      colors: {
        light: { ...base.colors.light },
        dark: { ...base.colors.dark }
      }
    },
    { key: 'revert-all', label: `reverted ${dirty.count} change${dirty.count === 1 ? '' : 's'}` }
  );
}

/** Apply a fully-formed tunable (randomize, URL restore): one history step,
    new base semantics decided by the caller through `base`. */
export function applyTunable(
  tunable: Tunable & { base: BaseSnapshot | null },
  key: string,
  label: string
) {
  const current = getStudioTheme();
  commit(
    {
      ...current,
      preset: tunable.preset,
      edited: tunable.edited,
      radius: tunable.radius,
      elevation: tunable.elevation,
      colors: {
        light: { ...tunable.colors.light },
        dark: { ...tunable.colors.dark }
      },
      base: tunable.base
    },
    { key, label }
  );
}

/* ---- Undo / redo / jump ------------------------------------------------ */

function applyEntry(entry: HistoryEntry) {
  const current = getStudioTheme();
  const tunable = entry.tunable;
  state = {
    ...current,
    preset: tunable.preset,
    edited: tunable.edited,
    radius: tunable.radius,
    elevation: tunable.elevation ? JSON.parse(JSON.stringify(tunable.elevation)) : null,
    colors: {
      light: { ...tunable.colors.light },
      dark: { ...tunable.colors.dark }
    },
    base: tunable.base
      ? {
          preset: tunable.base.preset,
          radius: tunable.base.radius,
          colors: {
            light: { ...tunable.base.colors.light },
            dark: { ...tunable.base.colors.dark }
          },
          elevation: tunable.base.elevation
            ? JSON.parse(JSON.stringify(tunable.base.elevation))
            : null
        }
      : null
  };
  refreshHistorySnapshot();
  emit();
}

export function undoStudio(): boolean {
  if (historyIndex <= 0) return false;
  historyIndex -= 1;
  applyEntry(historyEntries[historyIndex]!);
  return true;
}

export function redoStudio(): boolean {
  if (historyIndex >= historyEntries.length - 1) return false;
  historyIndex += 1;
  applyEntry(historyEntries[historyIndex]!);
  return true;
}

/** Jump to any step — the history strip's click. Undo and redo from there
    behave exactly as if the user had stepped through. */
export function jumpStudioHistory(index: number): boolean {
  if (index < 0 || index >= historyEntries.length || index === historyIndex) return false;
  historyIndex = index;
  applyEntry(historyEntries[index]!);
  return true;
}

export function canUndo(): boolean {
  return historyIndex > 0;
}

export function canRedo(): boolean {
  return historyIndex < historyEntries.length - 1;
}

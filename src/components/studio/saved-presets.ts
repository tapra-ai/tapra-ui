import type { ModeElevation, ModeTokens, StudioTheme, TokenKey } from './theme-state.ts';

/**
 * User-saved presets — the studio's local preset shelf, adopting the single
 * smartest data-model idea in the libraries.dev Studio: values are stored
 * PER THEME.
 *
 * Saving writes the mode being tuned as that preset's tuned half — plus the
 * other half ONLY when it diverges from the base it was built on. Applying
 * reads the half matching the mode being tuned, falling back to the other
 * half when the matching one was never tuned (exactly the libraries.dev
 * fallback). The untuned half then mirrors the tuned one — a complete
 * application always writes the full token truth, so the export contract
 * (a preset is complete, never partial) survives the per-theme economy.
 *
 * They live in localStorage: honest scope (no account backend exists here),
 * and the stored shape is exactly what an account sync would upload
 * verbatim, so the swap is one fetch when that backend exists.
 */

const STORAGE_KEY = 'tapra:ui-studio:presets';

export interface SavedPreset {
  id: string;
  name: string;
  radius: number;
  /**
   * Per-theme halves. At least one is always present — the tuned mode.
   * The other is absent when it matched its base at save time: nothing
   * tuned there, nothing worth storing. Legacy entries written before
   * per-theme values carry both halves and behave identically.
   */
  tokens: {
    light?: Partial<Record<TokenKey, string>>;
    dark?: Partial<Record<TokenKey, string>>;
  };
  /** Which half was being tuned when saved — the menu shows it. */
  tunedMode: 'light' | 'dark';
  elevation: ModeElevation | null;
  savedAt: number;
}

function validHalf(half: unknown): half is Partial<Record<TokenKey, string>> {
  return !!half && typeof half === 'object';
}

export function readSavedPresets(): SavedPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list.filter(
      (entry): entry is SavedPreset =>
        entry &&
        typeof entry.id === 'string' &&
        typeof entry.name === 'string' &&
        typeof entry.radius === 'number' &&
        entry.tokens &&
        typeof entry.tokens === 'object' &&
        (validHalf(entry.tokens.light) || validHalf(entry.tokens.dark))
    );
  } catch {
    return [];
  }
}

function writeSavedPresets(presets: SavedPreset[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(presets));
  } catch {
    /* Storage full or blocked — the Save button simply will not persist. */
  }
}

/** True when two token halves write identical values for every key either
    side carries — the divergence test the per-theme economy depends on. */
export function halvesEqual(
  a: Partial<Record<TokenKey, string>> | undefined,
  b: Partial<Record<TokenKey, string>> | undefined
): boolean {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const key of keys) {
    if ((a as Record<string, string | undefined> | undefined)?.[key] !== (b as Record<string, string | undefined> | undefined)?.[key]) {
      return false;
    }
  }
  return true;
}

/**
 * Snapshot the live theme as a new saved preset — per-theme. The tuned
 * half is always stored complete; the other half rides along only when it
 * diverges from the base it was tuned against (or when there is no base to
 * compare against — a base-less tuning stores both, because nothing can be
 * reconstructed later). Name collisions suffix.
 */
export function saveCurrentPreset(theme: StudioTheme, rawName: string): SavedPreset[] {
  const existing = readSavedPresets();
  const base = rawName.trim() || 'My preset';
  let name = base;
  let suffix = 2;
  while (existing.some((preset) => preset.name === name)) {
    name = `${base} ${suffix}`;
    suffix += 1;
  }
  const tuned = theme.mode;
  const other = tuned === 'light' ? 'dark' : 'light';
  const tokens: SavedPreset['tokens'] = {
    [tuned]: { ...theme.colors[tuned] }
  };
  const otherDiverges = theme.base ? !halvesEqual(theme.colors[other], theme.base.colors[other]) : true;
  if (otherDiverges) tokens[other] = { ...theme.colors[other] };

  const preset: SavedPreset = {
    id: `saved-${Date.now().toString(36)}`,
    name,
    radius: theme.radius,
    tokens,
    tunedMode: tuned,
    elevation: theme.elevation ? JSON.parse(JSON.stringify(theme.elevation)) : null,
    savedAt: Date.now()
  };
  const next = [...existing, preset];
  writeSavedPresets(next);
  return next;
}

export function deleteSavedPreset(id: string): SavedPreset[] {
  const next = readSavedPresets().filter((preset) => preset.id !== id);
  writeSavedPresets(next);
  return next;
}

/**
 * Resolve a saved preset into the complete token truth for application —
 * the libraries.dev fallback, adopted exactly: each side reads its own
 * tuned half when the preset carries one, falling back to the other half
 * when it was never tuned. Since at least one half always exists, both
 * sides always resolve complete.
 */
export function resolveSavedPreset(preset: SavedPreset): ModeTokens {
  const light = preset.tokens.light ?? preset.tokens.dark ?? {};
  const dark = preset.tokens.dark ?? preset.tokens.light ?? {};
  return {
    light: { ...light },
    dark: { ...dark }
  };
}

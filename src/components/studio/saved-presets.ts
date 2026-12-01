import type { ModeElevation, ModeTokens, StudioTheme } from './theme-state';

/**
 * User-saved presets — the studio's local preset shelf, mirroring the
 * libraries.dev Studio's save/delete contract. They live in localStorage:
 * honest scope (no account backend exists here), and the stored shape is
 * exactly what an account sync would upload verbatim, so the swap is one
 * fetch when that backend exists.
 *
 * A saved preset carries the complete token truth of the moment it was
 * saved — all 29 tokens per mode, the radius, the elevation — never a
 * reference to a base preset, so editing the base afterward cannot mutate
 * what the user saved.
 */

const STORAGE_KEY = 'tapra:ui-studio:presets';

export interface SavedPreset {
  id: string;
  name: string;
  radius: number;
  tokens: ModeTokens;
  elevation: ModeElevation | null;
  savedAt: number;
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
        typeof entry.tokens === 'object'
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

/** Snapshot the live theme as a new saved preset. Name collisions suffix. */
export function saveCurrentPreset(theme: StudioTheme, rawName: string): SavedPreset[] {
  const existing = readSavedPresets();
  const base = rawName.trim() || 'My preset';
  let name = base;
  let suffix = 2;
  while (existing.some((preset) => preset.name === name)) {
    name = `${base} ${suffix}`;
    suffix += 1;
  }
  const preset: SavedPreset = {
    id: `saved-${Date.now().toString(36)}`,
    name,
    radius: theme.radius,
    tokens: {
      light: { ...theme.colors.light },
      dark: { ...theme.colors.dark }
    },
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

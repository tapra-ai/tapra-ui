import { TOKEN_KEYS, type StudioTheme, type TokenKey } from './theme-state.ts';

/**
 * URL serialization — the studio's shareable-tuning-link contract and the
 * single most-requested feature libraries.dev never built. EVERY tunable
 * scalar of the workbench travels in the hash: radius, mode, direction, the
 * base preset id, the elevation source, and every color that diverges from
 * that base (delta encoding — a pristine preset link stays short, an edited
 * one grows by exactly what the user touched).
 *
 * Format (dotted, readable in a URL bar, debuggable by eye):
 *
 *   #s=v1.r8.ml.dl.pneutral.e-.ll#d4621a…
 *
 *   v1    version — unknown versions never decode, so the format can grow
 *   r     radius master, integer px
 *   m     mode being tuned: l | d
 *   d     preview direction: l | r
 *   p     base preset id (dirty tracking survives the round-trip)
 *   e     elevation source: a preset id, or '-' for flat
 *   l/d + keyIndex + hex(6|8)   one color write, light or dark side
 *
 * The hash is never read by the server — hydration renders the default and
 * the client applies the link state before first paint (theme-studio does
 * this in a layout effect), so sharing needs no server round-trip and the
 * same link works in dev, prod and static exports forever.
 */

const VERSION = 'v1';

export interface StudioUrlState {
  radius: number;
  mode: 'light' | 'dark';
  dir: 'ltr' | 'rtl';
  preset: string | null;
  /** Preset id the elevation is inherited from; null means flat. */
  elevationPreset: string | null;
  /** Sparse color writes per mode — only what diverges from the base. */
  tokens: {
    light: Partial<Record<TokenKey, string>>;
    dark: Partial<Record<TokenKey, string>>;
  };
}

const KEY_INDEX = new Map<TokenKey, number>(TOKEN_KEYS.map((key, index) => [key, index]));

function isHex(value: string): boolean {
  return /^[0-9a-f]{6}([0-9a-f]{2})?$/.test(value);
}

/**
 * Encode the tunable state. `baseColors` is the delta reference: writes that
 * match the base are dropped, keeping pristine links short. Colors are
 * normalized lowercase without the '#'.
 */
export function encodeStudioState(
  theme: Pick<StudioTheme, 'radius' | 'mode' | 'dir' | 'preset' | 'colors'>,
  baseColors: { light: Partial<Record<TokenKey, string>>; dark: Partial<Record<TokenKey, string>> },
  elevationPreset: string | null
): string {
  const parts: string[] = [
    VERSION,
    `r${Math.round(theme.radius)}`,
    `m${theme.mode === 'light' ? 'l' : 'd'}`,
    `d${theme.dir === 'ltr' ? 'l' : 'r'}`
  ];
  if (theme.preset) parts.push(`p${theme.preset}`);
  parts.push(`e${elevationPreset ?? '-'}`);
  for (const mode of ['light', 'dark'] as const) {
    const letter = mode === 'light' ? 'l' : 'd';
    const colors = theme.colors[mode];
    const base = baseColors[mode];
    for (let index = 0; index < TOKEN_KEYS.length; index += 1) {
      const key = TOKEN_KEYS[index]!;
      const value = colors[key];
      if (!value) continue;
      const normalized = value.replace('#', '').toLowerCase();
      const baseValue = base[key]?.replace('#', '').toLowerCase();
      if (normalized === baseValue) continue;
      if (!isHex(normalized)) continue;
      parts.push(`${letter}${index}${normalized}`);
    }
  }
  return `#s=${parts.join('.')}`;
}

/**
 * Parse a studio hash back into sparse state. Strictly validating: any
 * malformed fragment voids the whole link rather than half-applying a
 * tuning, because a half-applied theme is a lie the wall would tell.
 * Returns null for anything that is not a complete v1 payload.
 */
export function decodeStudioState(hash: string): StudioUrlState | null {
  const raw = hash.replace(/^#/, '');
  if (!raw.startsWith('s=')) return null;
  const parts = raw.slice(2).split('.').filter(Boolean);
  if (parts[0] !== VERSION) return null;

  let radius: number | null = null;
  let mode: 'light' | 'dark' | null = null;
  let dir: 'ltr' | 'rtl' | null = null;
  let preset: string | null = null;
  let elevationPreset: string | null = null;
  let sawElevation = false;
  const tokens: StudioUrlState['tokens'] = { light: {}, dark: {} };

  for (const part of parts.slice(1)) {
    const tag = part[0];
    if (tag === 'r' && radius === null) {
      const value = Number.parseInt(part.slice(1), 10);
      if (!Number.isFinite(value) || value < 0 || value > 32) return null;
      radius = value;
    } else if (tag === 'm' && mode === null && /^m[ld]$/.test(part)) {
      mode = part[1] === 'l' ? 'light' : 'dark';
    } else if (tag === 'd' && dir === null && /^d[lr]$/.test(part)) {
      dir = part[1] === 'l' ? 'ltr' : 'rtl';
    } else if (tag === 'p' && preset === null) {
      const id = part.slice(1);
      if (!/^[a-z0-9-]{1,40}$/.test(id)) return null;
      preset = id;
    } else if (tag === 'e' && !sawElevation) {
      const id = part.slice(1);
      if (id === '-') {
        elevationPreset = null;
      } else {
        if (!/^[a-z0-9-]{1,40}$/.test(id)) return null;
        elevationPreset = id;
      }
      sawElevation = true;
    } else if ((tag === 'l' || tag === 'd') && /^[ld]\d{1,2}[0-9a-f]{6}([0-9a-f]{2})?$/.test(part)) {
      /* Unambiguous split: the key index is 1–2 digits and the hex tail is
         exactly 8 chars when alpha rides along, else 6. Trying 8 first is
         correct because a 6-hex token never leaves room for a phantom 8th
         hex pair plus digits (see the module comment). */
      let hexLength = 0;
      let keyIndex = -1;
      for (const candidate of [8, 6]) {
        const digits = part.slice(1, part.length - candidate);
        if (/^\d{1,2}$/.test(digits)) {
          hexLength = candidate;
          keyIndex = Number.parseInt(digits, 10);
          break;
        }
      }
      const key = TOKEN_KEYS[keyIndex];
      if (!key || hexLength === 0) return null;
      const hex = part.slice(part.length - hexLength);
      const target = tag === 'l' ? tokens.light : tokens.dark;
      target[key] = `#${hex}`;
    } else {
      /* Anything foreign voids the link — a half-applied theme is a lie. */
      return null;
    }
  }

  if (radius === null || mode === null || dir === null || !sawElevation) return null;
  return { radius, mode, dir, preset, elevationPreset, tokens };
}

/**
 * Merge a decoded link over a complete base token set: every token the link
 * does not write falls back to the base, so the applied theme is always the
 * complete token truth the presets guarantee.
 */
export function mergeOverBase(
  decoded: StudioUrlState,
  baseColors: { light: Partial<Record<TokenKey, string>>; dark: Partial<Record<TokenKey, string>> }
): { light: Partial<Record<TokenKey, string>>; dark: Partial<Record<TokenKey, string>> } {
  return {
    light: { ...baseColors.light, ...decoded.tokens.light },
    dark: { ...baseColors.dark, ...decoded.tokens.dark }
  };
}

/** Index table re-exported for the verification script's independent decode. */
export function studioKeyIndex(): Map<TokenKey, number> {
  return KEY_INDEX;
}

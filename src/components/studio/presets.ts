import type { ModeTokens, TokenKey } from './theme-state';

/**
 * The preset library. Each preset is a complete token truth — every editable
 * token has a concrete hex per mode — so applying one never inherits stale
 * user edits through an unset key, and exporting one needs no reconstruction.
 *
 * Palettes are hand-built, not generator output:
 *
 * - tapra-rectangular: the docs site's own Limestone & Kerkennah tokens,
 *   mirrored from globals.css — the studio's home preset proves the docs
 *   look is itself nothing but a token set.
 * - neutral: stock shadcn zinc. The control group: what a consumer gets
 *   before they theme anything.
 * - ledgerline: invented fintech — deep teal, dark-first, green authority.
 * - gazette: invented media house — paper white, ink black, editorial red.
 * - pulse: invented consumer telecom — saturated blue/magenta, big radius.
 */
export interface Preset {
  id: string;
  name: string;
  blurb: string;
  radius: number;
  /** The two chips shown on the preset button: primary then orb accent. */
  chips: [string, string];
  tokens: ModeTokens;
}

type FullTokens = Record<TokenKey, string>;

function full(values: FullTokens): FullTokens {
  return values;
}

const tapraLight: FullTokens = full({
  '--background': '#faf2e4',
  '--foreground': '#1a1814',
  '--card': '#fffbf4',
  '--muted': '#f2e6d3',
  '--muted-foreground': '#635f54',
  '--border': '#e4d4bc',
  '--primary': '#ab4b18',
  '--primary-foreground': '#fff8ee',
  '--ring': '#d4621a',
  '--voice-user': '#f2e6d3',
  '--voice-user-foreground': '#1a1814',
  '--voice-agent': '#f8e3d0',
  '--voice-agent-foreground': '#1a1814',
  '--transcript-active': '#d4621a',
  '--orb-color-a': '#d4621a',
  '--orb-color-b': '#1e5b50'
});

const tapraDark: FullTokens = full({
  '--background': '#17140f',
  '--foreground': '#f3eee4',
  '--card': '#211d17',
  '--muted': '#100e0b',
  '--muted-foreground': '#a39b8c',
  '--border': '#342e26',
  '--primary': '#e67e35',
  '--primary-foreground': '#17140f',
  '--ring': '#e67e35',
  '--voice-user': '#100e0b',
  '--voice-user-foreground': '#f3eee4',
  '--voice-agent': '#3a2414',
  '--voice-agent-foreground': '#f3eee4',
  '--transcript-active': '#e67e35',
  '--orb-color-a': '#e67e35',
  '--orb-color-b': '#7cc7b6'
});

const neutralLight: FullTokens = full({
  '--background': '#fafafa',
  '--foreground': '#18181b',
  '--card': '#ffffff',
  '--muted': '#f4f4f5',
  '--muted-foreground': '#71717a',
  '--border': '#e4e4e7',
  '--primary': '#18181b',
  '--primary-foreground': '#fafafa',
  '--ring': '#71717a',
  '--voice-user': '#f4f4f5',
  '--voice-user-foreground': '#18181b',
  '--voice-agent': '#ffffff',
  '--voice-agent-foreground': '#18181b',
  '--transcript-active': '#18181b',
  '--orb-color-a': '#52525b',
  '--orb-color-b': '#a1a1aa'
});

const neutralDark: FullTokens = full({
  '--background': '#09090b',
  '--foreground': '#fafafa',
  '--card': '#18181b',
  '--muted': '#27272a',
  '--muted-foreground': '#a1a1aa',
  '--border': '#27272a',
  '--primary': '#fafafa',
  '--primary-foreground': '#18181b',
  '--ring': '#d4d4d8',
  '--voice-user': '#27272a',
  '--voice-user-foreground': '#fafafa',
  '--voice-agent': '#18181b',
  '--voice-agent-foreground': '#fafafa',
  '--transcript-active': '#fafafa',
  '--orb-color-a': '#d4d4d8',
  '--orb-color-b': '#52525b'
});

const ledgerlineLight: FullTokens = full({
  '--background': '#f4f7f6',
  '--foreground': '#0c1f1c',
  '--card': '#ffffff',
  '--muted': '#e4edeb',
  '--muted-foreground': '#47615c',
  '--border': '#c6d6d2',
  '--primary': '#0d5f52',
  '--primary-foreground': '#f2faf7',
  '--ring': '#0d9488',
  '--voice-user': '#e4edeb',
  '--voice-user-foreground': '#0c1f1c',
  '--voice-agent': '#d9eee8',
  '--voice-agent-foreground': '#0c1f1c',
  '--transcript-active': '#0d9488',
  '--orb-color-a': '#0d9488',
  '--orb-color-b': '#12b76a'
});

const ledgerlineDark: FullTokens = full({
  '--background': '#07110f',
  '--foreground': '#e8f4f0',
  '--card': '#0c1a17',
  '--muted': '#122420',
  '--muted-foreground': '#84a49d',
  '--border': '#1d332e',
  '--primary': '#2dd4a8',
  '--primary-foreground': '#04110d',
  '--ring': '#2dd4a8',
  '--voice-user': '#122420',
  '--voice-user-foreground': '#e8f4f0',
  '--voice-agent': '#0f2f28',
  '--voice-agent-foreground': '#d7f0e7',
  '--transcript-active': '#34e0b4',
  '--orb-color-a': '#2dd4a8',
  '--orb-color-b': '#34d399'
});

const gazetteLight: FullTokens = full({
  '--background': '#fdfcf8',
  '--foreground': '#17150f',
  '--card': '#ffffff',
  '--muted': '#f1eee3',
  '--muted-foreground': '#57534a',
  '--border': '#ddd8c8',
  '--primary': '#17150f',
  '--primary-foreground': '#fdfcf8',
  '--ring': '#b3341e',
  '--voice-user': '#f1eee3',
  '--voice-user-foreground': '#17150f',
  '--voice-agent': '#ffffff',
  '--voice-agent-foreground': '#17150f',
  '--transcript-active': '#b3341e',
  '--orb-color-a': '#17150f',
  '--orb-color-b': '#b3341e'
});

const gazetteDark: FullTokens = full({
  '--background': '#17150f',
  '--foreground': '#f2edde',
  '--card': '#201d15',
  '--muted': '#282419',
  '--muted-foreground': '#a89e87',
  '--border': '#3a3424',
  '--primary': '#f2edde',
  '--primary-foreground': '#17150f',
  '--ring': '#e2543a',
  '--voice-user': '#282419',
  '--voice-user-foreground': '#f2edde',
  '--voice-agent': '#201d15',
  '--voice-agent-foreground': '#f2edde',
  '--transcript-active': '#e2543a',
  '--orb-color-a': '#e2543a',
  '--orb-color-b': '#c9a227'
});

const pulseLight: FullTokens = full({
  '--background': '#f7f7ff',
  '--foreground': '#131330',
  '--card': '#ffffff',
  '--muted': '#eceafd',
  '--muted-foreground': '#50507a',
  '--border': '#d6d4f2',
  '--primary': '#3e2ee6',
  '--primary-foreground': '#ffffff',
  '--ring': '#e11fd0',
  '--voice-user': '#eceafd',
  '--voice-user-foreground': '#131330',
  '--voice-agent': '#ffe5f7',
  '--voice-agent-foreground': '#131330',
  '--transcript-active': '#e11fd0',
  '--orb-color-a': '#3e2ee6',
  '--orb-color-b': '#e11fd0'
});

const pulseDark: FullTokens = full({
  '--background': '#0a0a1f',
  '--foreground': '#f0f0ff',
  '--card': '#141433',
  '--muted': '#1c1c42',
  '--muted-foreground': '#9494c9',
  '--border': '#2a2a58',
  '--primary': '#7c6bff',
  '--primary-foreground': '#0a0a1f',
  '--ring': '#ff4fe3',
  '--voice-user': '#1c1c42',
  '--voice-user-foreground': '#f0f0ff',
  '--voice-agent': '#38184a',
  '--voice-agent-foreground': '#ffd9f4',
  '--transcript-active': '#ff4fe3',
  '--orb-color-a': '#7c6bff',
  '--orb-color-b': '#ff4fe3'
});

export const PRESETS: Preset[] = [
  {
    id: 'tapra-rectangular',
    name: 'Tapra Rectangular',
    blurb: 'the docs look',
    radius: 0,
    chips: ['#d4621a', '#1e5b50'],
    tokens: { light: tapraLight, dark: tapraDark }
  },
  {
    id: 'neutral',
    name: 'Neutral',
    blurb: 'stock shadcn zinc',
    radius: 8,
    chips: ['#18181b', '#a1a1aa'],
    tokens: { light: neutralLight, dark: neutralDark }
  },
  {
    id: 'ledgerline',
    name: 'Ledgerline',
    blurb: 'fintech · deep teal',
    radius: 10,
    chips: ['#2dd4a8', '#12b76a'],
    tokens: { light: ledgerlineLight, dark: ledgerlineDark }
  },
  {
    id: 'gazette',
    name: 'Gazette',
    blurb: 'editorial · ink & paper',
    radius: 2,
    chips: ['#17150f', '#b3341e'],
    tokens: { light: gazetteLight, dark: gazetteDark }
  },
  {
    id: 'pulse',
    name: 'Pulse',
    blurb: 'telecom · blue/magenta',
    radius: 16,
    chips: ['#3e2ee6', '#e11fd0'],
    tokens: { light: pulseLight, dark: pulseDark }
  }
];

export function presetById(id: string): Preset | undefined {
  return PRESETS.find((preset) => preset.id === id);
}

import type { ModeElevation, ModeTokens, TokenKey } from './theme-state';

/**
 * The preset library. Each preset is a complete token truth — every editable
 * token (all 29 the registry consumes: surfaces, accents, brand with its
 * hover/active extensions, destructive, voice layer, orb) has a concrete hex
 * per mode — so applying one never inherits stale user edits through an unset
 * key, and exporting one needs no reconstruction. The limestone input borders
 * that leaked onto the first Libraries preset are why this file cannot be
 * partial: a half-token preset is not a preset, it is a suggestion.
 *
 * Derivation discipline, written down so future presets follow it:
 * - surfaces form a ladder: background (page) < card/popover (content) <
 *   muted (recessed) in light; the ladder inverts in dark;
 * - --input is the form-control edge: usually --border or a step colder;
 * - --secondary is the quiet button: a hair darker than --muted, same family;
 * - --accent is the hover tint for ghost chrome: close to --muted, never loud;
 * - destructive is the ONE semantic constant across brands (danger is danger),
 *   tinted toward the brand's warmth or coolness; destructive-tint is its
 *   low-alpha wash composited on the surface;
 * - the voice layer aliases the surface ladder with intent: user bubbles are
 *   recessed (muted/secondary family), agent bubbles are card or a brand tint.
 *
 * Elevation is the structural half of a preset, orthogonal to color: null
 * means "stock component shadows stand" (flat presets), a ModeElevation means
 * layered soft shadows are written against the data-slot surface contract.
 *
 * The families, in order:
 *
 * - tapra-rectangular: the docs site's own Limestone & Kerkennah tokens,
 *   mirrored from globals.css — the studio's home preset proves the docs
 *   look is itself nothing but a token set.
 * - libraries: the libraries.dev surface language, reconstructed through
 *   pure tokens plus the elevation layer — near-white surfaces, CTA blue,
 *   hairline rings and their exact three-layer material shadows. The proof
 *   the token surface can reach a radically different brand.
 * - linear / stripe: the looks companies actually ship in 2026 — Linear's
 *   deep blue-grey dark with its indigo, Stripe's clean white blurple.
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
  /** The two chips shown on the preset entry: primary then orb accent. */
  chips: [string, string];
  tokens: ModeTokens;
  elevation: ModeElevation | null;
}

type FullTokens = Record<TokenKey, string>;

function full(values: FullTokens): FullTokens {
  return values;
}

/* ------------------------------------------------------------------------ */
/*  Tapra Rectangular — Limestone & Kerkennah, mirrored from globals.css     */
/* ------------------------------------------------------------------------ */

const tapraLight: FullTokens = full({
  '--background': '#faf2e4',
  '--foreground': '#1a1814',
  '--card': '#fffbf4',
  '--card-foreground': '#1a1814',
  '--popover': '#fffbf4',
  '--popover-foreground': '#1a1814',
  '--muted': '#f2e6d3',
  '--muted-foreground': '#635f54',
  '--secondary': '#f2e6d3',
  '--secondary-foreground': '#1a1814',
  '--accent': '#f2e6d3',
  '--accent-foreground': '#1a1814',
  '--border': '#e4d4bc',
  '--input': '#e4d4bc',
  '--primary': '#ab4b18',
  '--primary-foreground': '#fff8ee',
  '--primary-hover': '#9e421d',
  '--primary-active': '#823517',
  '--ring': '#d4621a',
  '--destructive': '#a3301f',
  '--destructive-foreground': '#fffbf4',
  '--destructive-tint': '#f6ded8',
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
  '--card-foreground': '#f3eee4',
  '--popover': '#211d17',
  '--popover-foreground': '#f3eee4',
  '--muted': '#100e0b',
  '--muted-foreground': '#a39b8c',
  '--secondary': '#211d17',
  '--secondary-foreground': '#f3eee4',
  '--accent': '#2a251e',
  '--accent-foreground': '#f3eee4',
  '--border': '#342e26',
  '--input': '#342e26',
  '--primary': '#e67e35',
  '--primary-foreground': '#17140f',
  '--primary-hover': '#f0924e',
  '--primary-active': '#f7a86c',
  '--ring': '#e67e35',
  '--destructive': '#f08a76',
  '--destructive-foreground': '#17140f',
  '--destructive-tint': '#43201a',
  '--voice-user': '#100e0b',
  '--voice-user-foreground': '#f3eee4',
  '--voice-agent': '#3a2414',
  '--voice-agent-foreground': '#f3eee4',
  '--transcript-active': '#e67e35',
  '--orb-color-a': '#e67e35',
  '--orb-color-b': '#7cc7b6'
});

/* ------------------------------------------------------------------------ */
/*  Libraries — the libraries.dev product surface, token-for-token           */
/*                                                                            */
/*  Extracted from their annotated stylesheet, not eyeballed:                */
/*  --bg #fdfdfd, --text #0d0d0d, cards #ffffff, chips #f4f4f4,              */
/*  card hairline rgba(0,0,0,0.06), CTA blue #0071fc, Pro accent.            */
/*  What hex cannot reach: their low-alpha borders are composited onto the   */
/*  surface they sit on, and their depth is the elevation layer's exact      */
/*  reproduction of --card-shadow and --menu-shadow.                         */
/* ------------------------------------------------------------------------ */

const librariesLight: FullTokens = full({
  '--background': '#fdfdfd',
  '--foreground': '#0d0d0d',
  '--card': '#ffffff',
  '--card-foreground': '#0d0d0d',
  '--popover': '#ffffff',
  '--popover-foreground': '#0d0d0d',
  '--muted': '#f4f4f4',
  '--muted-foreground': '#6c6c6c',
  '--secondary': '#f4f4f4',
  '--secondary-foreground': '#0d0d0d',
  '--accent': '#f1f1f1',
  '--accent-foreground': '#0d0d0d',
  /* rgba(0,0,0,0.06) composited on white — their --card-border, exact. */
  '--border': '#f0f0f0',
  /* A step darker than the card hairline — form controls need to read. */
  '--input': '#e2e2e2',
  '--primary': '#0071fc',
  '--primary-foreground': '#ffffff',
  '--primary-hover': '#0062d6',
  '--primary-active': '#0052b3',
  '--ring': '#0071fc',
  '--destructive': '#e5484d',
  '--destructive-foreground': '#ffffff',
  '--destructive-tint': '#fdebec',
  '--voice-user': '#f4f4f4',
  '--voice-user-foreground': '#0d0d0d',
  '--voice-agent': '#ffffff',
  '--voice-agent-foreground': '#0d0d0d',
  /* Their Pro tint ink #0062d6 — the one brand hue, darkened for text. */
  '--transcript-active': '#0062d6',
  '--orb-color-a': '#0071fc',
  '--orb-color-b': '#7db4ff'
});

const librariesDark: FullTokens = full({
  '--background': '#121212',
  '--foreground': '#ffffff',
  '--card': '#181818',
  '--card-foreground': '#ffffff',
  '--popover': '#181818',
  '--popover-foreground': '#ffffff',
  '--muted': '#242424',
  '--muted-foreground': '#cacaca',
  '--secondary': '#242424',
  '--secondary-foreground': '#ffffff',
  '--accent': '#2a2a2a',
  '--accent-foreground': '#ffffff',
  /* rgba(255,255,255,0.08) composited on #181818 — their dark hairline. */
  '--border': '#2e2e2e',
  '--input': '#383838',
  /* Their dark inversion: the accent brightens, ink-on-accent goes dark. */
  '--primary': '#55cfff',
  '--primary-foreground': '#121212',
  '--primary-hover': '#74d8ff',
  '--primary-active': '#9ae2ff',
  '--ring': '#55cfff',
  '--destructive': '#f2555a',
  '--destructive-foreground': '#1a0909',
  '--destructive-tint': '#3b161a',
  '--voice-user': '#242424',
  '--voice-user-foreground': '#ffffff',
  '--voice-agent': '#181818',
  '--voice-agent-foreground': '#ffffff',
  '--transcript-active': '#7db4ff',
  '--orb-color-a': '#55cfff',
  '--orb-color-b': '#0071fc'
});

/* Their exact material shadows, token-for-token:
   light cards — --card-shadow + the 1px ring baked into the same shadow;
   light overlays — --menu-shadow verbatim;
   dark cards — the inversion documented in their CSS: the ambient shadow
   deepens, the ring becomes an inset top highlight and an inset outer line;
   dark overlays — --menu-shadow's dark variant verbatim. */
const librariesElevation: ModeElevation = {
  light: {
    card: '0 1px 3px 0 rgba(0, 0, 0, 0.04), 0 0 0 1px rgba(0, 0, 0, 0.06)',
    overlay:
      '0 0 0 1px rgba(0, 0, 0, 0.06), 0 2px 6px rgba(0, 0, 0, 0.05), 0 4px 42px rgba(0, 0, 0, 0.06)'
  },
  dark: {
    card: '0 1px 3px 0 rgba(0, 0, 0, 0.04), inset 0 1px 0 0 rgba(255, 255, 255, 0.04), inset 0 0 0 1px rgba(196, 196, 196, 0.08)',
    overlay:
      '0 0 0 1px rgba(0, 0, 0, 0.06), 0 2px 6px rgba(0, 0, 0, 0.05), 0 4px 42px rgba(0, 0, 0, 0.24)'
  }
};

/* ------------------------------------------------------------------------ */
/*  Linear — deep blue-grey dark, indigo accent. Their app surfaces:         */
/*  background ~#08090a, raised #16181d, hairlines at white-8%, brand        */
/*  indigo #5e6ad2. Dark-first but complete both ways.                       */
/* ------------------------------------------------------------------------ */

const linearLight: FullTokens = full({
  '--background': '#f7f8f8',
  '--foreground': '#282a30',
  '--card': '#ffffff',
  '--card-foreground': '#282a30',
  '--popover': '#ffffff',
  '--popover-foreground': '#282a30',
  '--muted': '#f0f1f2',
  '--muted-foreground': '#6b7280',
  '--secondary': '#f0f1f2',
  '--secondary-foreground': '#282a30',
  '--accent': '#e8e9ec',
  '--accent-foreground': '#282a30',
  '--border': '#e6e8ea',
  '--input': '#d8dbe0',
  '--primary': '#4e5bce',
  '--primary-foreground': '#ffffff',
  '--primary-hover': '#4550bc',
  '--primary-active': '#3c45a3',
  '--ring': '#5e6ad2',
  '--destructive': '#eb5757',
  '--destructive-foreground': '#ffffff',
  '--destructive-tint': '#fdecec',
  '--voice-user': '#f0f1f2',
  '--voice-user-foreground': '#282a30',
  '--voice-agent': '#edeffa',
  '--voice-agent-foreground': '#282a30',
  '--transcript-active': '#4e5bce',
  '--orb-color-a': '#5e6ad2',
  '--orb-color-b': '#8f9bef'
});

const linearDark: FullTokens = full({
  '--background': '#08090a',
  '--foreground': '#f7f8f8',
  '--card': '#16181d',
  '--card-foreground': '#f7f8f8',
  '--popover': '#16181d',
  '--popover-foreground': '#f7f8f8',
  '--muted': '#1f2129',
  '--muted-foreground': '#8a8f98',
  '--secondary': '#1f2129',
  '--secondary-foreground': '#f7f8f8',
  '--accent': '#262932',
  '--accent-foreground': '#f7f8f8',
  '--border': '#26282f',
  '--input': '#30333c',
  '--primary': '#5e6ad2',
  '--primary-foreground': '#ffffff',
  '--primary-hover': '#6c78dc',
  '--primary-active': '#828de6',
  '--ring': '#5e6ad2',
  '--destructive': '#e56363',
  '--destructive-foreground': '#170909',
  '--destructive-tint': '#3a1a1e',
  '--voice-user': '#1f2129',
  '--voice-user-foreground': '#f7f8f8',
  '--voice-agent': '#23253a',
  '--voice-agent-foreground': '#f7f8f8',
  '--transcript-active': '#8f9bef',
  '--orb-color-a': '#5e6ad2',
  '--orb-color-b': '#8f9bef'
});

const linearElevation: ModeElevation = {
  light: {
    card: '0 1px 2px rgba(0, 0, 0, 0.05), 0 0 0 1px rgba(0, 0, 0, 0.04)',
    overlay:
      '0 0 0 1px rgba(0, 0, 0, 0.05), 0 4px 8px rgba(0, 0, 0, 0.06), 0 12px 32px rgba(0, 0, 0, 0.1)'
  },
  dark: {
    /* Linear's depth: almost no ambient light, so the shadow is near-black
       and wide, the ring an inset top highlight — same inversion reasoning
       libraries.dev documents, tuned colder. */
    card: '0 1px 2px rgba(0, 0, 0, 0.4), inset 0 1px 0 0 rgba(255, 255, 255, 0.03), inset 0 0 0 1px rgba(255, 255, 255, 0.04)',
    overlay:
      '0 0 0 1px rgba(255, 255, 255, 0.06), 0 4px 8px rgba(0, 0, 0, 0.35), 0 16px 48px rgba(0, 0, 0, 0.5)'
  }
};

/* ------------------------------------------------------------------------ */
/*  Stripe — clean white, blurple #635bff, lavender tints.                   */
/* ------------------------------------------------------------------------ */

const stripeLight: FullTokens = full({
  '--background': '#ffffff',
  '--foreground': '#0a2540',
  '--card': '#ffffff',
  '--card-foreground': '#0a2540',
  '--popover': '#ffffff',
  '--popover-foreground': '#0a2540',
  '--muted': '#f6f9fc',
  '--muted-foreground': '#425466',
  '--secondary': '#f6f9fc',
  '--secondary-foreground': '#0a2540',
  '--accent': '#eaf1f7',
  '--accent-foreground': '#0a2540',
  '--border': '#e6ebf1',
  '--input': '#d4dbe4',
  '--primary': '#635bff',
  '--primary-foreground': '#ffffff',
  '--primary-hover': '#524ad9',
  '--primary-active': '#433bb8',
  '--ring': '#635bff',
  '--destructive': '#df1b41',
  '--destructive-foreground': '#ffffff',
  '--destructive-tint': '#fde8ec',
  '--voice-user': '#f6f9fc',
  '--voice-user-foreground': '#0a2540',
  /* blurple at ~8% over white — the lavender chip tint Stripe ships. */
  '--voice-agent': '#efedff',
  '--voice-agent-foreground': '#0a2540',
  '--transcript-active': '#635bff',
  '--orb-color-a': '#635bff',
  '--orb-color-b': '#00d4ff'
});

const stripeDark: FullTokens = full({
  '--background': '#0e1420',
  '--foreground': '#ebf1fb',
  '--card': '#151c2e',
  '--card-foreground': '#ebf1fb',
  '--popover': '#151c2e',
  '--popover-foreground': '#ebf1fb',
  '--muted': '#1d2740',
  '--muted-foreground': '#9aa8bf',
  '--secondary': '#1d2740',
  '--secondary-foreground': '#ebf1fb',
  '--accent': '#242f4d',
  '--accent-foreground': '#ebf1fb',
  '--border': '#2a3450',
  '--input': '#364267',
  '--primary': '#8f89ff',
  '--primary-foreground': '#0e1420',
  '--primary-hover': '#a29dff',
  '--primary-active': '#b5b1ff',
  '--ring': '#8f89ff',
  '--destructive': '#ed4e6e',
  '--destructive-foreground': '#1c090d',
  '--destructive-tint': '#3a1722',
  '--voice-user': '#1d2740',
  '--voice-user-foreground': '#ebf1fb',
  '--voice-agent': '#262c55',
  '--voice-agent-foreground': '#ebf1fb',
  '--transcript-active': '#8f89ff',
  '--orb-color-a': '#8f89ff',
  '--orb-color-b': '#00d4ff'
});

const stripeElevation: ModeElevation = {
  light: {
    /* Stripe's signature: one barely-there contact shadow plus one long
       soft ambient — never a ring-heavy look. */
    card: '0 1px 1px rgba(10, 37, 64, 0.06), 0 4px 12px -2px rgba(10, 37, 64, 0.08)',
    overlay:
      '0 1px 1px rgba(10, 37, 64, 0.06), 0 6px 16px -2px rgba(10, 37, 64, 0.12), 0 16px 40px -8px rgba(10, 37, 64, 0.16)'
  },
  dark: {
    card: '0 1px 1px rgba(0, 0, 0, 0.3), 0 4px 12px -2px rgba(0, 0, 0, 0.4), inset 0 1px 0 0 rgba(235, 241, 251, 0.04)',
    overlay:
      '0 0 0 1px rgba(235, 241, 251, 0.06), 0 6px 16px -2px rgba(0, 0, 0, 0.45), 0 16px 40px -8px rgba(0, 0, 0, 0.55)'
  }
};

/* ------------------------------------------------------------------------ */
/*  Neutral — stock shadcn zinc, the control group                           */
/* ------------------------------------------------------------------------ */

const neutralLight: FullTokens = full({
  '--background': '#fafafa',
  '--foreground': '#18181b',
  '--card': '#ffffff',
  '--card-foreground': '#18181b',
  '--popover': '#ffffff',
  '--popover-foreground': '#18181b',
  '--muted': '#f4f4f5',
  '--muted-foreground': '#71717a',
  '--secondary': '#f4f4f5',
  '--secondary-foreground': '#18181b',
  '--accent': '#f4f4f5',
  '--accent-foreground': '#18181b',
  '--border': '#e4e4e7',
  '--input': '#e4e4e7',
  '--primary': '#18181b',
  '--primary-foreground': '#fafafa',
  '--primary-hover': '#27272a',
  '--primary-active': '#3f3f46',
  '--ring': '#71717a',
  '--destructive': '#dc2626',
  '--destructive-foreground': '#fafafa',
  '--destructive-tint': '#fdeaea',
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
  '--card-foreground': '#fafafa',
  '--popover': '#18181b',
  '--popover-foreground': '#fafafa',
  '--muted': '#27272a',
  '--muted-foreground': '#a1a1aa',
  '--secondary': '#27272a',
  '--secondary-foreground': '#fafafa',
  '--accent': '#27272a',
  '--accent-foreground': '#fafafa',
  '--border': '#27272a',
  '--input': '#27272a',
  '--primary': '#fafafa',
  '--primary-foreground': '#18181b',
  '--primary-hover': '#e4e4e7',
  '--primary-active': '#d4d4d8',
  '--ring': '#d4d4d8',
  '--destructive': '#f87171',
  '--destructive-foreground': '#18181b',
  '--destructive-tint': '#3f1d1d',
  '--voice-user': '#27272a',
  '--voice-user-foreground': '#fafafa',
  '--voice-agent': '#18181b',
  '--voice-agent-foreground': '#fafafa',
  '--transcript-active': '#fafafa',
  '--orb-color-a': '#d4d4d8',
  '--orb-color-b': '#52525b'
});

/* ------------------------------------------------------------------------ */
/*  Ledgerline / Gazette / Pulse — the invented brands                       */
/* ------------------------------------------------------------------------ */

const ledgerlineLight: FullTokens = full({
  '--background': '#f4f7f6',
  '--foreground': '#0c1f1c',
  '--card': '#ffffff',
  '--card-foreground': '#0c1f1c',
  '--popover': '#ffffff',
  '--popover-foreground': '#0c1f1c',
  '--muted': '#e4edeb',
  '--muted-foreground': '#47615c',
  '--secondary': '#e4edeb',
  '--secondary-foreground': '#0c1f1c',
  '--accent': '#d9e6e3',
  '--accent-foreground': '#0c1f1c',
  '--border': '#c6d6d2',
  '--input': '#aec6c0',
  '--primary': '#0d5f52',
  '--primary-foreground': '#f2faf7',
  '--primary-hover': '#0a5044',
  '--primary-active': '#084239',
  '--ring': '#0d9488',
  '--destructive': '#c62f3b',
  '--destructive-foreground': '#ffffff',
  '--destructive-tint': '#f9e6e7',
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
  '--card-foreground': '#e8f4f0',
  '--popover': '#0c1a17',
  '--popover-foreground': '#e8f4f0',
  '--muted': '#122420',
  '--muted-foreground': '#84a49d',
  '--secondary': '#122420',
  '--secondary-foreground': '#e8f4f0',
  '--accent': '#183029',
  '--accent-foreground': '#e8f4f0',
  '--border': '#1d332e',
  '--input': '#264139',
  '--primary': '#2dd4a8',
  '--primary-foreground': '#04110d',
  '--primary-hover': '#4cddba',
  '--primary-active': '#71e4c9',
  '--ring': '#2dd4a8',
  '--destructive': '#ee5a66',
  '--destructive-foreground': '#170a0b',
  '--destructive-tint': '#3d1a1c',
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
  '--card-foreground': '#17150f',
  '--popover': '#ffffff',
  '--popover-foreground': '#17150f',
  '--muted': '#f1eee3',
  '--muted-foreground': '#57534a',
  '--secondary': '#f1eee3',
  '--secondary-foreground': '#17150f',
  '--accent': '#e8e3d2',
  '--accent-foreground': '#17150f',
  '--border': '#ddd8c8',
  '--input': '#c9c3b0',
  '--primary': '#17150f',
  '--primary-foreground': '#fdfcf8',
  '--primary-hover': '#332f26',
  '--primary-active': '#4a463a',
  '--ring': '#b3341e',
  '--destructive': '#b3341e',
  '--destructive-foreground': '#fdfcf8',
  '--destructive-tint': '#f5e1da',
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
  '--card-foreground': '#f2edde',
  '--popover': '#201d15',
  '--popover-foreground': '#f2edde',
  '--muted': '#282419',
  '--muted-foreground': '#a89e87',
  '--secondary': '#282419',
  '--secondary-foreground': '#f2edde',
  '--accent': '#322d1f',
  '--accent-foreground': '#f2edde',
  '--border': '#3a3424',
  '--input': '#4a422e',
  '--primary': '#f2edde',
  '--primary-foreground': '#17150f',
  '--primary-hover': '#d8d2c0',
  '--primary-active': '#bdb6a0',
  '--ring': '#e2543a',
  '--destructive': '#e2543a',
  '--destructive-foreground': '#1c0c07',
  '--destructive-tint': '#3d1d12',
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
  '--card-foreground': '#131330',
  '--popover': '#ffffff',
  '--popover-foreground': '#131330',
  '--muted': '#eceafd',
  '--muted-foreground': '#50507a',
  '--secondary': '#eceafd',
  '--secondary-foreground': '#131330',
  '--accent': '#e0dcfb',
  '--accent-foreground': '#131330',
  '--border': '#d6d4f2',
  '--input': '#c0bdea',
  '--primary': '#3e2ee6',
  '--primary-foreground': '#ffffff',
  '--primary-hover': '#3325c4',
  '--primary-active': '#281da3',
  '--ring': '#e11fd0',
  '--destructive': '#e0245e',
  '--destructive-foreground': '#ffffff',
  '--destructive-tint': '#fce3ec',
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
  '--card-foreground': '#f0f0ff',
  '--popover': '#141433',
  '--popover-foreground': '#f0f0ff',
  '--muted': '#1c1c42',
  '--muted-foreground': '#9494c9',
  '--secondary': '#1c1c42',
  '--secondary-foreground': '#f0f0ff',
  '--accent': '#262654',
  '--accent-foreground': '#f0f0ff',
  '--border': '#2a2a58',
  '--input': '#393970',
  '--primary': '#7c6bff',
  '--primary-foreground': '#0a0a1f',
  '--primary-hover': '#9182ff',
  '--primary-active': '#a699ff',
  '--ring': '#ff4fe3',
  '--destructive': '#f4537e',
  '--destructive-foreground': '#1d0910',
  '--destructive-tint': '#41192b',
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
    tokens: { light: tapraLight, dark: tapraDark },
    elevation: null
  },
  {
    id: 'libraries',
    name: 'Libraries',
    blurb: 'libraries.dev surfaces',
    radius: 12,
    chips: ['#0071fc', '#7db4ff'],
    tokens: { light: librariesLight, dark: librariesDark },
    elevation: librariesElevation
  },
  {
    id: 'linear',
    name: 'Linear',
    blurb: 'deep blue-grey · indigo',
    radius: 10,
    chips: ['#5e6ad2', '#8f9bef'],
    tokens: { light: linearLight, dark: linearDark },
    elevation: linearElevation
  },
  {
    id: 'stripe',
    name: 'Stripe',
    blurb: 'clean white · blurple',
    radius: 8,
    chips: ['#635bff', '#00d4ff'],
    tokens: { light: stripeLight, dark: stripeDark },
    elevation: stripeElevation
  },
  {
    id: 'neutral',
    name: 'Neutral',
    blurb: 'stock shadcn zinc',
    radius: 8,
    chips: ['#18181b', '#a1a1aa'],
    tokens: { light: neutralLight, dark: neutralDark },
    elevation: null
  },
  {
    id: 'ledgerline',
    name: 'Ledgerline',
    blurb: 'fintech · deep teal',
    radius: 10,
    chips: ['#2dd4a8', '#12b76a'],
    tokens: { light: ledgerlineLight, dark: ledgerlineDark },
    elevation: null
  },
  {
    id: 'gazette',
    name: 'Gazette',
    blurb: 'editorial · ink & paper',
    radius: 2,
    chips: ['#17150f', '#b3341e'],
    tokens: { light: gazetteLight, dark: gazetteDark },
    elevation: null
  },
  {
    id: 'pulse',
    name: 'Pulse',
    blurb: 'telecom · blue/magenta',
    radius: 16,
    chips: ['#3e2ee6', '#e11fd0'],
    tokens: { light: pulseLight, dark: pulseDark },
    elevation: null
  }
];

export function presetById(id: string): Preset | undefined {
  return PRESETS.find((preset) => preset.id === id);
}

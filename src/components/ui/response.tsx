'use client';

import {
  createElement,
  isValidElement,
  memo,
  useMemo,
  type ComponentType,
  type ElementType,
  type ReactNode
} from 'react';
import { code as streamdownCodePlugin } from '@streamdown/code';
import {
  Streamdown,
  defaultComponents,
  type Components,
  type ExtraProps,
  type StreamdownProps
} from 'streamdown';

import { cn } from '@/lib/utils';

/**
 * Streaming markdown surface for agent answers, built on Streamdown.
 *
 * What this wrapper adds over a bare `<Streamdown>` (and over ElevenLabs UI's
 * response primitive, which is a bare wrapper), and why:
 *
 * - Self-sufficient typography. Every prose element is re-rendered here with
 *   its own Tailwind classes — literal strings in THIS file, so they survive
 *   in any copy-paste install. Streamdown's own default styling lives in
 *   node_modules and only reaches the browser if the user adds an `@source`
 *   scan directive to their CSS; depending on it renders agent answers as
 *   unstyled plaintext. Typography here is em-relative so one `text-sm` or
 *   `text-base` on the root rescales the whole answer.
 * - Direction without display:contents. Streamdown's own dir='auto' wraps
 *   every block in a display:contents div, which silently breaks its own
 *   architecture: space-y margins don't apply to those wrappers, the
 *   streaming caret's ::after cannot render on them, and first/last-child
 *   trims hit the wrappers instead of the content. So the `dir` prop is
 *   consumed HERE and never passed down: the DOM stays flat (streamdown's
 *   caret, spacing and trims all work as designed) and direction is resolved
 *   per block by dir attributes on the prose elements themselves — 'auto'
 *   first-strong resolution by default, or the forced value the caller asked
 *   for. Voice agents answer in whatever language the caller used — Derja,
 *   French, English, often mixed inside one response — so every block-level
 *   element resolves its own base direction and trailing punctuation never
 *   teleports to the wrong edge. List ITEMS resolve individually — an Arabic
 *   item inside a French list right-aligns with its marker on the right —
 *   while the list container inherits the surrounding direction, because
 *   HTML's dir='auto' scan skips dir-carrying descendants entirely and the
 *   container would otherwise fall back to LTR. dir is never set on INLINE
 *   elements — a dir attribute changes the bidi embedding level of a run
 *   and can reorder the very mixed-script line it was meant to fix. Inline
 *   code is physical content: pinned dir='ltr', never split into
 *   per-character spans.
 *   Blockquotes scan their content for the first strong character
 *   (descending past dir-carrying children, which the HTML algorithm skips)
 *   so the rail lands on the side the quote actually reads from; they are
 *   deliberately NOT italic: synthesized oblique Arabic is a
 *   legibility regression, so the quote reads as a quote through border,
 *   tone and indent instead.
 * - Real syntax highlighting. Streamdown 2.x ships no highlighter — it is
 *   a plugin architecture, and a bare <Streamdown> renders every code block
 *   as monochrome text. The @streamdown/code shiki plugin is wired in by
 *   default (merge-overridable through the plugins prop); it lives in
 *   streamdown's lazily-imported highlight chunk, so responses without code
 *   never pay for grammars.
 * - Streamdown chrome, restyled deterministically. The code-block and table
 *   shells (copy buttons, dropdowns, headers) are Streamdown-internal and
 *   cannot be re-classed from outside, so a small scoped stylesheet (injected
 *   once, React-19-hoisted) paints them from the same core tokens — links too,
 *   because overriding the `a` component would strip Streamdown's link-safety
 *   modal and new-tab behavior. The sheet uses attribute selectors Streamdown
 *   itself documents (`data-streamdown`), no `!important`, no layering games:
 *   unlayered author CSS simply wins over Tailwind's layered utilities, so
 *   the chrome looks identical whether or not streamdown's dist is scanned.
 * - Honest memoization. The memo comparator shallow-compares ALL props —
 *   children, className, components and every rest prop. ElevenLabs' response
 *   primitive memoized on children alone, so a changed className or callback
 *   silently rendered stale; that is a documented bug, not a pattern.
 * - Reduced motion. Streamdown ships no `prefers-reduced-motion` handling at
 *   all; the injected sheet stops its word-cascade animation and the caret
 *   blink while keeping color/opacity feedback.
 *
 * Streamdown still owns everything behavioral: incomplete-markdown repair
 * mid-stream, sanitization, copy/download/fullscreen controls, table
 * scrolling. User-supplied `components` always win — theirs
 * replace these defaults entirely, never wrapped against their will.
 *
 * Server-safety note: Streamdown itself is a client component library, so
 * this file ships 'use client' — the markdown render belongs to the browser.
 */

export type ResponseProps = StreamdownProps;

/* ————————————————————————————————————————————————————————————————
 * Scoped chrome + links + caret + reduced-motion stylesheet.
 * Injected once per page: React 19 hoists and dedupes it — one sheet total.
 * Everything is scoped to attributes streamdown renders or to the response
 * root, so it cannot leak into the host app; logical properties throughout,
 * so RTL correctness is free.
 * ———————————————————————————————————————————————————————————————— */
const RESPONSE_STYLES = `
/* — Links. Styled here rather than through a component override so that
     streamdown keeps its behavior: target=_blank rel=noreferrer, the
     link-safety confirmation modal (which renders the link as a <button>),
     and the provisional dashed state while the closing paren is still
     streaming in. — */
[data-slot='response'] a,
[data-slot='response'] [data-streamdown='link'] {
  color: var(--primary);
  font-weight: 500;
  text-decoration-line: underline;
  text-decoration-color: color-mix(in oklab, var(--primary) 40%, transparent);
  text-decoration-thickness: 1px;
  text-underline-offset: 3px;
  overflow-wrap: anywhere;
  border-radius: 2px;
  transition: text-decoration-color 150ms ease;
}
[data-slot='response'] a:hover,
[data-slot='response'] [data-streamdown='link']:hover {
  text-decoration-color: var(--primary);
}
[data-slot='response'] a:focus-visible,
[data-slot='response'] [data-streamdown='link']:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}
/* The link-safety button must look like a link, not a button. */
[data-slot='response'] button[data-streamdown='link'] {
  appearance: none;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  cursor: pointer;
  text-align: start;
}
/* Mid-stream provisional links: dashed until the link completes. */
[data-slot='response'] a[data-incomplete='true'],
[data-slot='response'] [data-streamdown='link'][data-incomplete='true'] {
  text-decoration-style: dashed;
  text-decoration-color: var(--muted-foreground);
}

/* — Streaming caret: tinted, gently blinking. Streamdown decides WHAT the
     caret is (a ::after on the container's last block) and suppresses it on
     incomplete code/table blocks; how it looks is ours. Because direction is
     resolved without display:contents wrappers (see the header comment), the
     caret actually renders — upstream, it can't. Shells are flex columns, so
     a caret inside them would become a stray flex item: it is suppressed
     there entirely. The CONTENT must be set here too: streamdown paints it
     with an after:content-[var(--streamdown-caret)] Tailwind arbitrary-value
     class living in its dist, which a copy-paste install never scans — so
     without this rule the caret is styled but invisible, everywhere. The
     fallback is normal (no caret) so a finished stream leaves no residue:
     the variable only exists while isAnimating is true. — */
[data-slot='response'] > *:last-child:not([data-sd-caret-hidden])::after {
  content: var(--streamdown-caret, normal);
  color: var(--primary);
  animation: tapra-response-caret 1.1s ease-in-out infinite;
}
[data-slot='response'] > [data-streamdown='code-block']:last-child::after,
[data-slot='response'] > [data-streamdown='table-wrapper']:last-child::after {
  content: normal;
  animation: none;
}
@keyframes tapra-response-caret {
  0%, 100% { opacity: 1; }
  50% { opacity: 0; }
}

/* — Code-block shell: concentric radii (outer = inner + padding), a muted
     shell around a background-colored body. — */
[data-streamdown='code-block'] {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-block: 1em;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius, 0.5rem) + 4px);
  background: var(--muted);
}
[data-slot='response'] > [data-streamdown='code-block']:first-child { margin-block-start: 0; }
[data-slot='response'] > [data-streamdown='code-block']:last-child { margin-block-end: 0; }
[data-streamdown='code-block-header'] {
  display: flex;
  align-items: center;
  height: 1.5rem;
  padding-inline-start: 4px;
  color: var(--muted-foreground);
  font-size: 0.75rem;
}
[data-streamdown='code-block-body'] {
  overflow-x: auto;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius, 0.5rem) - 2px);
  background: var(--background);
  font-size: 0.8125em;
  line-height: 1.6;
}
[data-streamdown='code-block-body'] pre {
  margin: 0;
}

/* — Line structure + numbers. Streamdown marks numbered code with literal
     counter classes on <code> and renders each line as a direct <span>; the
     counter CSS itself lives in its lazily-loaded highlighting chunk, which
     a copy-paste install never scans — so line numbers are implemented here,
     self-sufficiently, and therefore DEFAULT ON in this component. Line spans
     are forced block-level either way so empty lines keep their height even
     in unhighlighted fallback rendering. — */
[data-streamdown='code-block-body'] code[class*='counter-reset'] {
  counter-reset: line;
}
[data-streamdown='code-block-body'] code > span {
  display: block;
}
[data-streamdown='code-block-body'] code[class*='counter-increment'] > span::before {
  counter-increment: line;
  content: counter(line);
  display: inline-block;
  width: 2ch;
  margin-inline-end: 1.25em;
  text-align: end;
  font-size: 0.8125em;
  font-variant-numeric: tabular-nums;
  color: var(--muted-foreground);
  opacity: 0.6;
  user-select: none;
}

/* — Highlight token colors. Streamdown applies shiki colors ONLY through
     Tailwind arbitrary-value classes (text-[var(--sdm-c,inherit)]) living
     in its dist: un-scanned, the variables resolve to nothing and CODE TEXT
     IS INVISIBLE — a functional break, not a cosmetic one, in every install
     that doesn't scan streamdown. Painted here with streamdown's exact dual
     -theme chain: light values by default, dark overrides scoped under the
     same .dark ancestor class its own utilities use. — */
[data-streamdown='code-block-body'] pre {
  color: var(--sdm-fg, inherit);
  background-color: var(--sdm-bg, transparent);
}
[data-streamdown='code-block-body'] span[style] {
  color: var(--sdm-c, inherit);
}
[data-streamdown='code-block-body'] span[style*='--sdm-tbg'] {
  background-color: var(--sdm-tbg);
}
.dark [data-streamdown='code-block-body'] pre {
  color: var(--shiki-dark, var(--sdm-fg, inherit));
  background-color: var(--shiki-dark-bg, var(--sdm-bg, transparent));
}
.dark [data-streamdown='code-block-body'] span[style] {
  color: var(--shiki-dark, var(--sdm-c, inherit));
}
.dark [data-streamdown='code-block-body'] span[style*='--sdm-tbg'] {
  background-color: var(--shiki-dark-bg, var(--sdm-tbg));
}

/* — Action clusters (copy/download): progressive disclosure — hidden until
     hover or keyboard focus reaches the block, always visible on touch.
     Opacity only: no layout shift, no positional motion. — */
[data-streamdown='code-block-actions'] {
  position: absolute;
  inset-block-start: 8px;
  inset-inline-end: 8px;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius, 0.5rem) - 2px);
  background: color-mix(in oklab, var(--muted) 82%, transparent);
  backdrop-filter: blur(8px);
  opacity: 0;
  transition: opacity 150ms ease;
  pointer-events: auto;
}
[data-streamdown='code-block']:hover [data-streamdown='code-block-actions'],
[data-streamdown='code-block']:focus-within [data-streamdown='code-block-actions'] {
  opacity: 1;
}
@media (hover: none) {
  [data-streamdown='code-block-actions'] { opacity: 1; }
}

/* — Chrome buttons (code + table controls): exact-property transitions,
     visible focus rings, tactile press. Streamdown's own classes use
     transition-all and ship no focus style; both are corrected here. — */
[data-streamdown='code-block-actions'] button,
[data-streamdown='table-wrapper'] button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.5rem;
  height: 1.5rem;
  padding: 0;
  border-radius: 4px;
  color: var(--muted-foreground);
  cursor: pointer;
  transition-property: color, background-color, transform;
  transition-duration: 120ms;
  transition-timing-function: ease;
}
[data-streamdown='code-block-actions'] button:hover:not(:disabled),
[data-streamdown='table-wrapper'] button:hover:not(:disabled) {
  color: var(--foreground);
  background: color-mix(in oklab, var(--foreground) 7%, transparent);
}
[data-streamdown='code-block-actions'] button:active:not(:disabled),
[data-streamdown='table-wrapper'] button:active:not(:disabled) {
  transform: scale(0.96);
}
[data-streamdown='code-block-actions'] button:focus-visible,
[data-streamdown='table-wrapper'] button:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}
[data-streamdown='code-block-actions'] button:disabled,
[data-streamdown='table-wrapper'] button:disabled {
  opacity: 0.45;
  cursor: default;
}

/* — Table shell: same concentric-surface language as code blocks. The scroll
     container is always the wrapper's LAST child (the optional controls row
     is first), which keeps the selector structural rather than class-based. — */
[data-streamdown='table-wrapper'] {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-block: 1em;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius, 0.5rem) + 4px);
  background: var(--muted);
}
[data-slot='response'] > [data-streamdown='table-wrapper']:first-child { margin-block-start: 0; }
[data-slot='response'] > [data-streamdown='table-wrapper']:last-child { margin-block-end: 0; }
[data-streamdown='table-wrapper'] > div:last-child {
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius, 0.5rem) - 2px);
  background: var(--background);
}
[data-streamdown='table-wrapper'] table {
  width: 100%;
  border-collapse: collapse;
}

/* — Format dropdowns (copy/download as CSV/TSV/markdown). Their positioning
     classes live in streamdown's dist; these rules make them correct in any
     install. The hook class names are streamdown's own, scoped under the
     table wrapper so collisions are impossible in practice. — */
[data-streamdown='table-wrapper'] .relative { position: relative; }
[data-streamdown='table-wrapper'] .absolute {
  position: absolute;
  inset-inline-end: 0;
  inset-block-start: 100%;
  z-index: 20;
  min-width: 8.5rem;
  margin-block-start: 4px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius, 0.5rem) - 2px);
  background: var(--popover, var(--background));
  color: var(--popover-foreground, var(--foreground));
  box-shadow:
    0 1px 2px rgb(0 0 0 / 0.05),
    0 8px 24px -8px rgb(0 0 0 / 0.18);
}
[data-streamdown='table-wrapper'] .absolute button {
  width: 100%;
  height: auto;
  padding: 7px 10px;
  border-radius: 0;
  font-size: 0.8125rem;
  text-align: start;
  justify-content: flex-start;
}

/* — The fullscreen table overlay is portaled outside the response root; it
     still carries streamdown's attribute, so it is safe to paint globally. — */
[data-streamdown='table-fullscreen'] {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  flex-direction: column;
  background: var(--background);
}

/* — Images: the 1px low-opacity outline that keeps edges crisp on any
     surface (pure black in light, pure white in dark — tinted neutrals read
     as dirt), plus a focus ring on the download control. Positioning and
     hover chrome are streamdown's own and already progressive-disclosure. — */
[data-streamdown='image'] {
  outline: 1px solid rgb(0 0 0 / 0.1);
  outline-offset: -1px;
}
.dark [data-streamdown='image'] {
  outline-color: rgb(255 255 255 / 0.1);
}
[data-streamdown='image-wrapper'] button:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}
[data-streamdown='image-wrapper'] button {
  transition-property: opacity, background-color;
  transition-duration: 150ms;
}

/* — Task-list checkboxes pick up the theme's primary. — */
[data-slot='response'] input[type='checkbox'] {
  accent-color: var(--primary);
  margin-inline-end: 0.35em;
}

/* — Portaled surfaces: the link-safety modal and the fullscreen table are
     rendered into document.body, outside [data-slot='response'], and their
     layout classes (rounded-xl, shadow-lg, end-4, backdrop-blur) live in
     streamdown's unscanned dist. Painted globally here — the attributes are
     streamdown's own, so collisions are impossible in practice. Without this,
     the modal is a square, shadowless, unblurred box with its close button
     parked on top of the title: broken in exactly the installs this
     component exists for. — */
[data-streamdown='link-safety-modal'] {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in oklab, var(--background) 50%, transparent);
  backdrop-filter: blur(4px);
}
[data-streamdown='link-safety-modal'] > div {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: 28rem;
  margin-inline: 16px;
  padding: 24px;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius, 0.5rem) + 4px);
  background: var(--popover, var(--background));
  color: var(--popover-foreground, var(--foreground));
  box-shadow:
    0 1px 2px rgb(0 0 0 / 0.06),
    0 16px 48px -12px rgb(0 0 0 / 0.25);
}
/* The close button is streamdown's first direct button child of the dialog,
   absolutely parked at the top-inline-end corner. */
[data-streamdown='link-safety-modal'] > div > button:first-child {
  position: absolute;
  inset-block-start: 12px;
  inset-inline-end: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.75rem;
  height: 1.75rem;
  padding: 0;
  border-radius: calc(var(--radius, 0.5rem) - 2px);
  color: var(--muted-foreground);
  cursor: pointer;
  transition-property: color, background-color, transform;
  transition-duration: 120ms;
  transition-timing-function: ease;
}
[data-streamdown='link-safety-modal'] > div > button:first-child:hover {
  color: var(--foreground);
  background: var(--muted);
}
[data-streamdown='link-safety-modal'] > div > button:first-child:active {
  transform: scale(0.96);
}
[data-streamdown='link-safety-modal'] > div > button:first-child:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}
/* The destination URL chip: physical content, pinned LTR with isolation —
   a URL inside an RTL page must never reorder. */
[data-streamdown='link-safety-modal'] div[class*='break-all'] {
  direction: ltr;
  text-align: start;
  unicode-bidi: isolate;
  overflow-wrap: anywhere;
  border-radius: calc(var(--radius, 0.5rem) - 2px);
  background: var(--muted);
  padding: 10px 12px;
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.8125rem;
}
/* The two action buttons carry look-critical classes in the dist too —
   repaint both from tokens, primary action in --primary. */
[data-streamdown='link-safety-modal'] div[class*='break-all'] + div > button {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 2.25rem;
  padding: 6px 10px;
  border-radius: calc(var(--radius, 0.5rem) - 2px);
  font-size: 0.8125rem;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition-property: color, background-color, transform;
  transition-duration: 120ms;
  transition-timing-function: ease;
}
[data-streamdown='link-safety-modal'] div[class*='break-all'] + div > button:active {
  transform: scale(0.97);
}
[data-streamdown='link-safety-modal'] div[class*='break-all'] + div > button:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}
[data-streamdown='link-safety-modal'] div[class*='break-all'] + div > button:first-child {
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--foreground);
}
[data-streamdown='link-safety-modal'] div[class*='break-all'] + div > button:first-child:hover {
  background: var(--muted);
}
[data-streamdown='link-safety-modal'] div[class*='break-all'] + div > button:last-child {
  background: var(--primary);
  color: var(--primary-foreground);
}
[data-streamdown='link-safety-modal'] div[class*='break-all'] + div > button:last-child:hover {
  background: color-mix(in oklab, var(--primary) 88%, transparent);
}

/* — Scrollbars on the scrollable shells (code bodies, table scroll
     containers). Chrome/Safari/Firefox all honor the thin + color pair
     (standard since 2023); the webkit rules give the bar a visible track
     presence on platforms still painting overlay scrollbars. Honest
     affordance: a wide table or a long code line must never look complete
     when it is truncated. — */
[data-streamdown='code-block-body'],
[data-streamdown='table-wrapper'] > div:last-child {
  scrollbar-width: thin;
  scrollbar-color: color-mix(in oklab, var(--muted-foreground) 45%, transparent) transparent;
}
[data-streamdown='code-block-body']::-webkit-scrollbar,
[data-streamdown='table-wrapper'] > div:last-child::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
[data-streamdown='code-block-body']::-webkit-scrollbar-thumb,
[data-streamdown='table-wrapper'] > div:last-child::-webkit-scrollbar-thumb {
  background: color-mix(in oklab, var(--muted-foreground) 35%, transparent);
  border-radius: 8px;
  border: 2px solid transparent;
  background-clip: padding-box;
}
[data-streamdown='code-block-body']::-webkit-scrollbar-thumb:hover,
[data-streamdown='table-wrapper'] > div:last-child::-webkit-scrollbar-thumb:hover {
  background: color-mix(in oklab, var(--muted-foreground) 55%, transparent);
  border: 2px solid transparent;
  background-clip: padding-box;
}
[data-streamdown='code-block-body']::-webkit-scrollbar-track,
[data-streamdown='table-wrapper'] > div:last-child::-webkit-scrollbar-track {
  background: transparent;
}
[data-streamdown='code-block-body']::-webkit-scrollbar-corner,
[data-streamdown='table-wrapper'] > div:last-child::-webkit-scrollbar-corner {
  background: transparent;
}

/* — Raw code blocks: streamdown renders these for languages outside the
     highlighter's set (or when no highlighter is wired). Their dist classes
     never scan, so paint them in the same shell language as highlighted
     bodies — a consumer should never see the difference. — */
[data-streamdown='raw-code-block'] {
  margin-block: 1em;
  overflow-x: auto;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: calc(var(--radius, 0.5rem) - 2px);
  background: var(--background);
  font-size: 0.8125em;
  line-height: 1.6;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in oklab, var(--muted-foreground) 45%, transparent) transparent;
}

/* — The word-cascade animation (opt-in animated prop). The keyframes and
     rules ship in streamdown/styles.css — a file copy-paste installs never
     import, so the cascade silently never plays. Inlined here verbatim from
     streamdown 2.8.1 (Apache-2.0); the reduced-motion block below still wins
     over it. Only active when the caller passes animated, so static
     responses pay nothing. — */
@keyframes sd-fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes sd-blurIn {
  from { opacity: 0; filter: blur(4px); }
  to { opacity: 1; filter: blur(0); }
}
@keyframes sd-slideUp {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: translateY(0); }
}
[data-slot='response'] [data-sd-animate] {
  animation: var(--sd-animation, sd-fadeIn) var(--sd-duration, 150ms)
    var(--sd-easing, ease) var(--sd-delay, 0ms) both;
}
@keyframes sd-markerIn {
  from { color: transparent; }
}
[data-slot='response'] [data-sd-animate-marker]::marker {
  animation: sd-markerIn var(--sd-marker-duration, 150ms)
    var(--sd-marker-easing, ease) var(--sd-marker-delay, 0ms) both;
}

/* — Reduced motion: streamdown has no reduced-motion handling of its own.
     The word cascade and marker fades stop entirely; the caret goes solid.
     Color and opacity feedback elsewhere stays — that is comprehension, not
     motion. — */
@media (prefers-reduced-motion: reduce) {
  [data-slot='response'] [data-sd-animate],
  [data-slot='response'] [data-sd-animate-marker]::marker {
    animation: none !important;
  }
  [data-slot='response'] > *:last-child:not([data-sd-caret-hidden])::after {
    animation: none;
  }
  [data-streamdown='code-block-actions'],
  [data-streamdown='code-block-actions'] button,
  [data-streamdown='table-wrapper'] button {
    transition-duration: 0ms;
  }
}
`;

/* ————————————————————————————————————————————————————————————————
 * Prose element overrides. Classes are em-relative so the whole answer
 * rescales from the root font-size; margins self-trim via first:/last:,
 * which works correctly because direction is resolved without wrappers —
 * top-level blocks really ARE the container's first/last children, and
 * nested blocks (list items, blockquotes) don't double their gaps.
 * ———————————————————————————————————————————————————————————————— */

type AnyComponentProps = Record<string, unknown> & ExtraProps;

/**
 * The permissive component shape this map is built from. Streamdown's
 * `Components` types each key against its exact JSX element props, which are
 * structurally incompatible with any index-signature-bearing props bag — so
 * entries are authored permissively and the map crosses into `Components`
 * once, at the object boundary, rather than pretending per-key variance works.
 */
type AnyComponent = ComponentType<AnyComponentProps>;

type ResolvedDir = 'auto' | 'ltr' | 'rtl';

/**
 * Build a block-level prose renderer: bare semantic tag, base classes merged
 * BEFORE any user className (so tailwind-merge lets users win conflicts),
 * direction forced AFTER the prop spread — even a dir attribute carried by
 * the markdown AST must not pin a paragraph, since per-block resolution is
 * the correct answer for code-switched text. Blocks only: never use this
 * for inline elements. Pass dir=null to write NO dir attribute at all (the
 * element inherits its parent's direction) — the right answer for list
 * containers, whose items resolve individually.
 */
function proseBlock(tag: string, baseClasses: string, dir: ResolvedDir | null): AnyComponent {
  const ProseBlock = ({ node: _node, className, children, ...props }: AnyComponentProps) =>
    createElement(
      tag as ElementType,
      {
        ...props,
        ...(dir === null ? {} : { dir }),
        className: cn(baseClasses, className as string | undefined)
      },
      children as ReactNode
    );
  ProseBlock.displayName = `ResponseProse(${tag})`;
  return ProseBlock;
}

/** Inline-level prose: same class merging, but no dir — direction of inline
    runs belongs to the Unicode bidi algorithm, not to attributes. */
function proseInline(tag: string, baseClasses: string): AnyComponent {
  const ProseInline = ({ node: _node, className, children, ...props }: AnyComponentProps) =>
    createElement(
      tag as ElementType,
      { ...props, className: cn(baseClasses, className as string | undefined) },
      children as ReactNode
    );
  ProseInline.displayName = `ResponseProse(${tag})`;
  return ProseInline;
}

/**
 * First-strong direction detection over a ReactNode tree, implementing what
 * HTML's dir='auto' algorithm CANNOT do on container elements: scan INTO
 * descendants that carry their own dir attributes. Per the HTML spec, an
 * element with dir='auto' skips any descendant that has a dir attribute of
 * its own — correct for paragraphs, but catastrophic for containers whose
 * children are the very blocks that resolve per-element (our p/li/th/td).
 * The container falls back to inherited direction instead of its content's,
 * which parks an Arabic blockquote's rail on the wrong side. Emoji,
 * numbers, punctuation and other weak/neutral characters are skipped
 * exactly as the spec's P2/P3 rules require.
 */
const RTL_RANGES = /[֐-߿יִ-﷿ﹰ-﻿ࢠ-ࣿ]/;
const LTR_LETTER = /[A-Za-zªµºÀ-ÖØ-öø-ˁˆ-ˑˠ-ˤˬˮͰ-ͿΆ-ωϷ-⦄]/;

function firstStrongInText(text: string): 'ltr' | 'rtl' | null {
  for (const char of text) {
    if (RTL_RANGES.test(char)) return 'rtl';
    if (LTR_LETTER.test(char)) return 'ltr';
  }
  return null;
}

function firstStrongInNode(node: ReactNode): 'ltr' | 'rtl' | null {
  if (node === null || node === undefined || typeof node === 'boolean') return null;
  if (typeof node === 'string' || typeof node === 'number') {
    return firstStrongInText(String(node));
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = firstStrongInNode(child);
      if (hit) return hit;
    }
    return null;
  }
  if (isValidElement(node)) {
    // Code blocks are physical LTR content but they are chrome, not prose —
    // a quote whose first strong text lives inside a fence still belongs to
    // the paragraph before it. Inline code is Latin-ish physical content
    // too, but tiny: treat it as neutral and keep scanning past it so the
    // prose decides.
    const tagName = (node.props as { node?: { tagName?: string } }).node?.tagName;
    if (tagName === 'pre' || tagName === 'code') return null;
    return firstStrongInNode((node.props as { children?: ReactNode }).children);
  }
  return null;
}

/**
 * List items replicate the one behavior of streamdown's default that matters:
 * a tight list item whose only child is a paragraph renders the paragraph's
 * CONTENT, so single-line items don't carry paragraph margins. Everything
 * else — margins, marker tint, task-list marker suppression, nested-list
 * cadence — is the typography above.
 *
 * MARKER GEOMETRY: markers render outside-positioned per the ITEM's own
 * direction (an Arabic item in a French list right-aligns, marker on the
 * right). Outside markers sit in the item's margin area, NOT the list's
 * padding — so the room comes from ms on the item itself, which resolves
 * per-item direction automatically. The list container carries no dir and
 * no indent of its own: nested lists inherit the item's direction (correct)
 * and never fall back to LTR the way dir='auto' does when every child li
 * carries its own dir attribute.
 */
function makeListItem(dir: ResolvedDir): AnyComponent {
  const ResponseListItem = ({ node: _node, className, children, ...props }: AnyComponentProps) => {
    const items = (Array.isArray(children) ? children : [children]).filter(
      (child) => child !== null && child !== undefined && child !== '' && child !== '\n'
    );
    const single = items.length === 1 ? items[0] : null;
    const content =
      single !== null &&
      isValidElement(single) &&
      (single.props as { node?: { tagName?: string } }).node?.tagName === 'p'
        ? (single.props as { children?: ReactNode }).children
        : children;
    return createElement(
      'li',
      {
        ...props,
        dir,
        className: cn(
          'my-[0.3em] ms-[1.4em] first:mt-0 last:mb-0 marker:text-muted-foreground [&:has(>input[type=checkbox])]:list-none [&>ul]:my-[0.3em] [&>ol]:my-[0.3em]',
          className as string | undefined
        )
      },
      content as ReactNode
    );
  };
  ResponseListItem.displayName = 'ResponseProse(li)';
  return ResponseListItem;
}

/**
 * Blockquotes resolve direction by first-strong scanning of their CONTENT
 * (see firstStrongInNode): the rail must sit on the side the quote actually
 * reads from. dir='auto' on the element itself always falls back to
 * inherited direction, because every paragraph inside carries its own dir
 * attribute and the HTML scan skips it — proven empirically, not theory.
 */
function makeBlockquote(dir: ResolvedDir): AnyComponent {
  const ResponseBlockquote = ({
    node: _node,
    className,
    children,
    ...props
  }: AnyComponentProps) => {
    const resolved = dir === 'auto' ? (firstStrongInNode(children as ReactNode) ?? 'auto') : dir;
    return createElement(
      'blockquote',
      {
        ...props,
        dir: resolved,
        className: cn(
          'my-[1em] border-s-2 border-border ps-[1em] text-muted-foreground first:mt-0 last:mb-0',
          className as string | undefined
        )
      },
      children as ReactNode
    );
  };
  ResponseBlockquote.displayName = 'ResponseProse(blockquote)';
  return ResponseBlockquote;
}

/** Inline code is physical content: pinned LTR with bidi isolation so a
    Latin token inside an Arabic sentence never reorders, while
    box-decoration-clone keeps the chip intact across line wraps. Fenced
    blocks delegate wholesale to streamdown — it owns highlighting, the
    language header and the copy/download controls. */
function ResponseCode({ node, className, children, ...props }: AnyComponentProps) {
  if ('data-block' in props) {
    const DefaultCode = defaultComponents.code as ElementType;
    return createElement(DefaultCode, { node, className, ...props }, children as ReactNode);
  }
  return createElement(
    'code',
    {
      ...props,
      dir: 'ltr',
      className: cn(
        'wrap-break-word box-decoration-clone rounded-[4px] border border-border/70 bg-muted px-[0.3em] py-[0.1em] font-mono text-[0.875em]',
        className as string | undefined
      )
    },
    children as ReactNode
  );
}
ResponseCode.displayName = 'ResponseProse(code)';

/**
 * The prose overrides, computed once per direction mode at module load —
 * component identity is stable per mode, so these never invalidate
 * Streamdown's internal memos. Three static maps rather than runtime factory
 * calls: identity is what keeps memoized blocks from re-rendering.
 *
 * Heading scale is deliberately compact — answers render inside chat
 * surfaces, not articles: h1 in a response is a section title, not a page
 * title. No tracking-tight anywhere: letter-spacing on Arabic is
 * typographically wrong even where joining survives.
 */
function buildComponentMap(dir: ResolvedDir): Record<string, AnyComponent> {
  return {
    p: proseBlock('p', 'my-[0.85em] first:mt-0 last:mb-0', dir),
    h1: proseBlock(
      'h1',
      'mt-[1.4em] mb-[0.5em] text-[1.45em] leading-[1.25] font-semibold first:mt-0',
      dir
    ),
    h2: proseBlock(
      'h2',
      'mt-[1.35em] mb-[0.45em] text-[1.25em] leading-[1.3] font-semibold first:mt-0',
      dir
    ),
    h3: proseBlock(
      'h3',
      'mt-[1.25em] mb-[0.4em] text-[1.1em] leading-[1.35] font-semibold first:mt-0',
      dir
    ),
    h4: proseBlock(
      'h4',
      'mt-[1.2em] mb-[0.35em] text-[1em] leading-[1.4] font-semibold first:mt-0',
      dir
    ),
    h5: proseBlock(
      'h5',
      'mt-[1.15em] mb-[0.3em] text-[0.9em] leading-[1.4] font-semibold first:mt-0',
      dir
    ),
    h6: proseBlock(
      'h6',
      'mt-[1.1em] mb-[0.3em] text-[0.85em] leading-[1.45] font-semibold first:mt-0',
      dir
    ),
    ul: proseBlock(
      'ul',
      'my-[0.85em] list-disc list-outside first:mt-0 last:mb-0',
      dir === 'auto' ? null : dir
    ),
    ol: proseBlock(
      'ol',
      'my-[0.85em] list-decimal list-outside first:mt-0 last:mb-0',
      dir === 'auto' ? null : dir
    ),
    li: makeListItem(dir),
    blockquote: makeBlockquote(dir),
    hr: proseBlock('hr', 'my-[1.75em] border-border first:mt-0 last:mb-0', dir),
    strong: proseInline('strong', 'font-semibold'),
    th: proseBlock(
      'th',
      'sticky top-0 z-10 whitespace-nowrap border-b border-border bg-muted px-[0.75em] py-[0.5em] text-start font-semibold tabular-nums',
      dir
    ),
    td: proseBlock('td', 'px-[0.75em] py-[0.5em] align-top tabular-nums', dir),
    tbody: proseInline('tbody', 'divide-y divide-border'),
    tr: proseInline('tr', 'transition-colors duration-100 hover:bg-muted/40'),
    code: ResponseCode
    // Not overridden on purpose: a (streamdown owns link safety + new-tab —
    // styled via the scoped sheet instead), pre (streamdown injects data-block
    // through it), table (streamdown's wrapper owns copy/download/fullscreen),
    // thead, img, section, sup, sub — structural defaults, not typography.
  };
}

const COMPONENT_MAPS: Record<ResolvedDir, Components> = {
  auto: buildComponentMap('auto') as Components,
  ltr: buildComponentMap('ltr') as Components,
  rtl: buildComponentMap('rtl') as Components
};

function shallowEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (Object.is(a, b)) return true;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(
    (key) => Object.prototype.hasOwnProperty.call(b, key) && Object.is(a[key], b[key])
  );
}

/**
 * The default plugin set: @streamdown/code wires the shiki highlighter into
 * streamdown's lazy highlighted-body chunk. This is NOT optional decoration:
 * streamdown 2.x ships no highlighter at all, so without the plugin every
 * code block renders as plain monochrome text — including in the shiki
 * variable chain the scoped sheet repaints. The plugin's own highlighters
 * (and grammars) load lazily per language, so a response with no code never
 * pays for it. One module-level instance: identity-stable, so memoized
 * blocks never re-render over it. User plugins merge AFTER — theirs win
 * conflicts, mirroring the components contract.
 */
const DEFAULT_PLUGINS: NonNullable<StreamdownProps['plugins']> = {
  code: streamdownCodePlugin
};

function ResponseComponent({
  className,
  components,
  dir = 'auto',
  lineNumbers = true,
  plugins,
  ...props
}: ResponseProps) {
  // The merged map is memoized on the USER'S object identity: inline object
  // literals in a parent render no longer invalidate every markdown block.
  const merged = useMemo<Components>(
    () => ({ ...COMPONENT_MAPS[dir], ...components }),
    [dir, components]
  );
  const mergedPlugins = useMemo(() => ({ ...DEFAULT_PLUGINS, ...plugins }), [plugins]);

  return (
    <>
      {/* React 19 hoists this once per precedence key — one stylesheet no
          matter how many responses are on screen. */}
      {/* React 19 hoists/dedupes <style> only with BOTH href and precedence —
          precedence alone renders one inline copy per response on the page
          (verified empirically). */}
      <style href='tapra-response' precedence='tapra-registry'>
        {RESPONSE_STYLES}
      </style>
      {/*
        No wrapper div, and `dir` deliberately NOT passed down: streamdown's
        container IS the root, flat. Direction is carried by the block
        elements themselves (see the header comment), which keeps streamdown's
        own caret, spacing and first/last trims functional. The classes passed
        here merge inside streamdown after its own (tailwind-merge), so
        `space-y-0` neutralizes its coarse space-y-4 cadence in favor of the
        per-element em rhythm above. Line numbers default ON: the counter CSS
        streamdown ships for them lives in its lazily-imported chunk (which a
        copy-paste install never scans), so the scoped stylesheet implements
        the counter itself — they work everywhere, pass `lineNumbers={false}`
        for a cleaner docs-style surface. For streaming surfaces, pass
        `caret='block'` (or 'circle') plus `isAnimating` — the caret renders
        tinted and blinking, shaped by the scoped stylesheet.
      */}
      <Streamdown
        lineNumbers={lineNumbers}
        components={merged}
        plugins={mergedPlugins}
        data-slot='response'
        className={cn('wrap-break-word space-y-0 leading-[1.7]', className)}
        {...props}
      />
    </>
  );
}

export const Response = memo(ResponseComponent, (before, after) =>
  // Explicit shallow comparator over ALL props — the anti-ElevenLabs clause.
  shallowEqual(
    before as unknown as Record<string, unknown>,
    after as unknown as Record<string, unknown>
  )
);

Response.displayName = 'Response';

// Re-exported so users typing against this file can extend the map without
// importing streamdown types directly.
export type { Components as ResponseComponents, ExtraProps as ResponseExtraProps };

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
 *   teleports to the wrong edge; list containers resolve too, keeping markers
 *   on the correct side. dir is never set on INLINE elements — a dir
 *   attribute changes the bidi embedding level of a run and can reorder the
 *   very mixed-script line it was meant to fix. Inline code is physical
 *   content: pinned dir='ltr', never split into per-character spans.
 *   Blockquotes are deliberately NOT italic: synthesized oblique Arabic is a
 *   legibility regression, so the quote reads as a quote through border,
 *   tone and indent instead.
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
 * mid-stream, sanitization, code highlighting, copy/download/fullscreen
 * controls, table scrolling. User-supplied `components` always win — theirs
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
     there entirely. — */
[data-slot='response'] > *:last-child:not([data-sd-caret-hidden])::after {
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
 * for inline elements.
 */
function proseBlock(tag: string, baseClasses: string, dir: ResolvedDir): AnyComponent {
  const ProseBlock = ({ node: _node, className, children, ...props }: AnyComponentProps) =>
    createElement(
      tag as ElementType,
      { ...props, dir, className: cn(baseClasses, className as string | undefined) },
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
 * List items replicate the one behavior of streamdown's default that matters:
 * a tight list item whose only child is a paragraph renders the paragraph's
 * CONTENT, so single-line items don't carry paragraph margins. Everything
 * else — margins, marker tint, task-list marker suppression, nested-list
 * cadence — is the typography above.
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
          'my-[0.3em] ps-[0.2em] first:mt-0 last:mb-0 marker:text-muted-foreground [&:has(>input[type=checkbox])]:list-none [&>ul]:my-[0.3em] [&>ol]:my-[0.3em]',
          className as string | undefined
        )
      },
      content as ReactNode
    );
  };
  ResponseListItem.displayName = 'ResponseProse(li)';
  return ResponseListItem;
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
    ul: proseBlock('ul', 'my-[0.85em] list-disc list-outside ps-[1.4em] first:mt-0 last:mb-0', dir),
    ol: proseBlock(
      'ol',
      'my-[0.85em] list-decimal list-outside ps-[1.4em] first:mt-0 last:mb-0',
      dir
    ),
    li: makeListItem(dir),
    blockquote: proseBlock(
      'blockquote',
      'my-[1em] border-s-2 border-border ps-[1em] text-muted-foreground first:mt-0 last:mb-0',
      dir
    ),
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

function ResponseComponent({
  className,
  components,
  dir = 'auto',
  lineNumbers = true,
  ...props
}: ResponseProps) {
  // The merged map is memoized on the USER'S object identity: inline object
  // literals in a parent render no longer invalidate every markdown block.
  const merged = useMemo<Components>(
    () => ({ ...COMPONENT_MAPS[dir], ...components }),
    [dir, components]
  );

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

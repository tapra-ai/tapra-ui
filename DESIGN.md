# Tapra UI — design contract

The rules every component in this registry keeps. Read before writing or
reviewing any component. Derived from deep research into ElevenLabs UI,
Vercel AI Elements, shadcn/ui (2026), Base UI and Paper Shaders — and from
their documented failures.

## What this is

A copy-paste component registry (shadcn model) for voice agents, transcription
and audio. Not an npm package: users own the code. Base UI primitives, Tailwind
v4, React 19, Next.js. RTL-first and bidi-correct — the differentiator nobody
else ships. All interactive logic is provider-agnostic: no API keys, no SDK,
no backend assumptions.

## Theme-neutral by default, brands live in presets

**Shipped components carry no Tapra look.** Every radius is token-derived —
`rounded-lg`/`md`/`sm` resolving against the consumer's `--radius` scale —
or `rounded-full` on parts that are pill- or circle-shaped in the neutral
theme. Out of the box, installed into a stock shadcn project (`--radius:
0.5rem`), the registry renders rounded, the way ElevenLabs UI or shadcn
itself renders. A component must never hard-code `rounded-none` or any other
flat value to force a brand look: brand geometry is a THEME decision, and
themes are CSS the consumer copies — not behavior baked into the component.

A brand look ships as a **preset**: a block of CSS a consumer pastes into
their own stylesheet. The Tapra-rectangular preset lives at the end of the
docs app's `src/app/globals.css`, annotated as copy-ready documentation. It
has three mechanisms, each covering what the previous cannot:

1. `--radius: 0` plus explicit zeroing of the static scale steps
   (`--radius-xs/xl/2xl/3xl/4xl`, which are static in Tailwind v4's default
   theme). This flattens every token-derived radius — bubbles, cards,
   buttons, inputs, the message grouping cascade — with no per-element work.
   Out-of-range `calc()` results clamp to the border-radius range per CSS
   Values 4, so derivation chains never produce invalid declarations. And
   because custom properties inherit, a subtree that re-declares `--radius`
   rounds up again with no help from the rest of the preset.
2. `rounded-full` is not token-derived (`calc(infinity * 1px)`), and a
   pill's natural shape lives in the component classes themselves — no
   token write can reach it. The preset therefore flattens pills and thumbs
   **by data-slot, radius-scoped**: every rule is prefixed
   `[data-radius='0']` and carries a `:not()` guard encoding nearest-carrier
   logic in pure selectors. The attribute is the control plane — the docs
   app carries `data-radius='0'` on `<html>` (flat is the site default) and
   any subtree opts out by re-declaring the attribute non-zero (the theme
   studio's preview scope does exactly this from the active preset). A
   rounded scope inside the flat page keeps every natural shape **with no
   inverse rules** — the old restore-the-pills mechanism is deleted, not
   patched. The one configuration selectors cannot express is the inverse
   alternation (flat inside rounded inside flat); it is not a real layout
   and the docs app never builds it.
3. Fixed-pixel radii — arbitrary `rounded-[4px]`/`rounded-[2px]` and hard
   px values in component-colocated CSS — cannot see tokens at all and get
   their own lines in the same radius-scoped table. (Bare `rounded` is a
   static 4px in v4 and is therefore banned in shipped components: use
   `rounded-sm`, which is the same 4px in the default theme but
   token-derived, so presets can flatten it.)

**The keep-list: intrinsically circular elements are never flattened, in any
theme.** They stay `rounded-full` (or circular canvas) everywhere:

1. the orb disc and voice-disc visuals (they ARE circles) — including the
   voice-picker audition discs and their skeleton placeholders,
2. avatars and speaker-initial circles,
3. tiny status/presence dots (size ≤ size-2.5).

Everything else circular in the neutral theme — play/transport buttons,
loading spinners, selection check circles — is a SHAPE, not an identity:
it flattens with the preset like every pill.

Canvas bar radii (`barRadius` on waveform/live-waveform/bar-visualizer) are
pixel parameters, not CSS: their defaults are the neutral rounded look (2,
1.5, and full-pill respectively) and a rectangular presentation passes
`barRadius={0}` at the use site. Sharp corners must read as precision, not
harshness: never drop the hairline border when dropping a radius, keep
spacing optically balanced, and let crisp edges align to the grid.

## The five contracts

### 1. Customization without breakage

**Structure and behavior are invariant; visuals are parameters.**

- **Tokens**: components reference core shadcn tokens (`bg-primary`,
  `text-muted-foreground`…) and the semantic voice layer. The voice layer is
  ALWAYS consumed with use-site fallbacks — `var(--voice-user, var(--muted))` —
  so components work in any stock shadcn theme with zero global writes, and a
  user re-theming `--voice-user` changes everything in one place. Never ship
  unprefixed global cssVars; the optional `voice-theme-tokens` registry item is
  the only thing that writes globals. **Token semantics are strict**:
  `--voice-user`/`--voice-agent` are SURFACE colors (lane backgrounds) — never
  paint ink, glyphs or meter bars with them (they collide with the background
  and vanish). Ink-level capture presence (meter bars, recording glyphs, live
  accents) uses `--voice-ring` with `--primary` fallback.
- **No Tapra-brand tokens in registry components** (`--brand`, `--link`,
  `--ink-2`…). Those belong to tapra.tn, not to users. Exception: the docs app
  itself uses them freely.
- **State is data**: every state machine writes `data-state`, `data-active`,
  `data-playing`… attributes. CSS does the reacting. Never make color DECISIONS
  in JS (no media queries for color logic, colors always resolve from computed
  CSS at paint time). The one sanctioned exception: canvas components may
  observe ancestor-chain `class`/`style` mutations purely as a REPAINT TRIGGER
  — a theme flip must reschedule painting or the frozen frame stays stale
  (waveform/orb pattern: observer marks dirty, resolution still happens in
  CSS terms at paint time). Parked loops (reduced motion) need this most.
- **Visual parameters are props with defaults and documented ranges**:
  `barWidth`, `barGap`, `colors`, `seed`, `speed`, `sensitivity`. Clamp and
  sanitize every numeric input. `seed` makes randomness deterministic.
- **className merges, never replaces**: always `cn(defaults, className)`.
  Every structural sub-part carries `data-slot="<part>"` so users can target
  `*:data-[slot=x]` / `has-data-[slot=x]` without prop drilling.
- **Canvas colors resolve at runtime** from CSS variables or `currentColor`
  (getComputedStyle), never hardcoded hex. Re-read on theme change cheaply
  (resolve per resize/visibility change, not per frame).
- **Composition**: compound parts with context for multi-part components;
  `render` prop (Base UI pattern) for element substitution — never `asChild`.
  High-frequency lists (transcript words) take render callbacks.
  `classNames` maps only where sub-parts can't be components.

### 2. RTL and bidi

- **Media time is physical**: scrubbers, waveforms, timelines force `dir="ltr"`
  internally. Pointer math is physical (`clientX - rect.left`) — correct
  BECAUSE the surface is always LTR. No `rtl:` inversion of time, ever.
- **Everything else is logical**: `ms-`/`me-`/`ps-`/`pe-`/`start-`/`end-`,
  `text-start`, never `ml-`/`left-`/`text-left` in component chrome.
- **Transcript text resolves direction per segment**: `dir="auto"` or
  token-level `dir` with `[unicode-bidi:isolate]` runs via voice-core's
  `isolateRuns`/`tokenDirections`. Mixed Derja/French/English lines never
  reorder; punctuation never jumps edges. Timestamps: `dir="ltr"` +
  `tabular-nums`. Speaker names and inline content: `<bdi>` or isolate.
- **Alignment props are `start`/`end`**, never `left`/`right`.

### 3. Performance

- **Zero React renders per frame, ever.** rAF loops write to refs, canvas,
  DOM attributes. React state commits on gesture END or discrete events only.
- **Audio input is injected, never acquired**: visualizers take a stream,
  an analyser binding, a ref, or a getter — they NEVER call getUserMedia
  themselves. `useAudioAnalyser` is the one shared contract.
- **Canvas loops pause**: when `document.hidden`, when offscreen
  (IntersectionObserver), and honor `prefers-reduced-motion` (static frame).
  DPR capped at 2. No per-frame allocations: reuse typed arrays, read
  getBoundingClientRect on resize not per frame.
- **One WebGL-free policy**: all visuals are canvas 2D. No three.js, no Rive,
  no runtime CDN assets — everything procedural or bundled.
- **Memoize with correct comparators**: compare ALL props or use locality-aware
  comparison; a stale aria-* or onClick is a bug (ElevenLabs ships several).

### 4. Accessibility

- Every interactive surface: correct role, label, keyboard. Scrubbers are
  `role="slider"` with tabIndex, arrow keys (±1s, shift ±5s), Home/End —
  discrete input commits immediately.
- **Media sliders announce TIME in human units.** `aria-valuetext` speaks
  "0:42 of 2:15" — position with duration context — through voice-core's
  `formatTimePosition`, the one formatter every write path (drag, keys,
  playback pump, React commits) shares. `aria-valuemax` is the duration in
  seconds, never a raster or peak count. Surfaces whose value is not a media
  time re-phrase through the `formatValueText` prop (a volume slider speaks
  percent) — patching the attribute behind the bar's back is forbidden.
  Positions track playback live in compositions that play, imperatively,
  through the same pump that moves the playhead — a screen reader user hears
  the note advance, never a frozen cursor beside a moving wipe. Peak indices
  and bucket counts are raster coordinates: they never reach a screen reader
  as quantities.
- Pointer events, never mouse events: touch and pen scrub the same way.
  Pointer capture on drag start; the owning pointer id filters multi-touch.
- `prefers-reduced-motion` disables sweeps, pulses, smooth-scroll.
- No hardcoded English in component behavior: user-facing strings are props
  with defaults. aria-labels adapt to state ("Pause", not "Voice Button").
- Surrogate-safe string handling: iterate with `Array.from`, never slice
  for initials/graphemes.
- Never wrap Arabic characters in per-char spans — joining breaks. Per-word
  spans yes (with trailing space inside the isolate), per-character never.

### 5. Honesty in packaging

- Every prop type exported. All dependencies declared exactly (what's imported
  is what's listed). registryDependencies complete — install must produce
  compiling code on a stock shadcn+Base UI project.
- One canonical state vocabulary across the library:
  `idle | connecting | listening | thinking | speaking | error` (+ `recording`
  where capture is literal). Orb and visualizers consume the same names.
- No dead props, no demo data inside components, no English-only formatting
  baked in, no `exampleTracks` exports.

## Registry layout

```
ui/src/
  lib/voice-core.ts          # pure logic: bidi, time, scrub math, audio numerics
  hooks/use-audio-analyser.ts
  hooks/use-stable-callback.ts
  components/ui/<component>.tsx   # one file per component — the shipped sources
  blocks/voice-call/         # composed block
  registry/examples/         # docs-only demos (not shipped)
```

Build (`scripts/build-registry.mjs`) inlines sources into `public/r/<name>.json`
per the shadcn registry-item schema. Import paths need no rewriting because
shipped files land exactly on their alias paths (`@/lib/voice-core`,
`@/components/ui/<name>`). Inter-item dependencies use absolute URLs
(`https://ui.tapra.tn/r/<name>.json`, base overridable at build time).
Primitives (`button`…) are bare registryDependencies resolving to the user's
own shadcn registry.

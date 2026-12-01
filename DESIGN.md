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

## The rectangular design language

**Tapra surfaces have square corners.** Cards, buttons, inputs, bubbles,
chips, rails, thumbs, menus — `rounded-none`, hard-coded in component classes
(not just zeroed tokens), so the rectangular look survives installation into a
consumer project whose theme sets `--radius: 0.5rem`. The docs app additionally
sets `--radius: 0` in globals.css for anything token-derived.

The only elements that keep `rounded-full` are **intrinsically circular**:

1. the orb disc and voice-disc visuals (they ARE circles),
2. small avatar/person dots,
3. tiny status/presence dots (size ≤ size-2.5).

Canvas bar radii (`barRadius` on waveform/live-waveform/bar-visualizer)
default to `0`; the prop and roundRect path remain as an opt-in customization
knob. Sharp corners must read as precision, not harshness: never drop the
hairline border when dropping a radius, keep spacing optically balanced, and
let crisp edges align to the grid.

## The five contracts

### 1. Customization without breakage

**Structure and behavior are invariant; visuals are parameters.**

- **Tokens**: components reference core shadcn tokens (`bg-primary`,
  `text-muted-foreground`…) and the semantic voice layer. The voice layer is
  ALWAYS consumed with use-site fallbacks — `var(--voice-user, var(--muted))` —
  so components work in any stock shadcn theme with zero global writes, and a
  user re-theming `--voice-user` changes everything in one place. Never ship
  unprefixed global cssVars; the optional `tapra-voice-theme` registry item is
  the only thing that writes globals.
- **No Tapra-brand tokens in registry components** (`--brand`, `--link`,
  `--ink-2`…). Those belong to tapra.tn, not to users. Exception: the docs app
  itself uses them freely.
- **State is data**: every state machine writes `data-state`, `data-active`,
  `data-playing`… attributes. CSS does the reacting. Never sniff themes in JS
  (no MutationObserver on `<html>`, no media queries in JS for color decisions).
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
ui/src/registry/
  lib/voice-core.ts        # pure logic: bidi, time, scrub math, audio numerics
  hooks/use-audio-analyser.ts
  hooks/use-stable-callback.ts
  ui/<component>.tsx       # one file per component
  blocks/voice-call/       # composed block
  examples/                # docs-only demos (not shipped)
```

Build (`scripts/build-registry.mjs`) inlines sources into `public/r/<name>.json`
per the shadcn registry-item schema. Import paths need no rewriting because
shipped files land exactly on their alias paths (`@/lib/voice-core`,
`@/components/ui/<name>`). Inter-item dependencies use absolute URLs
(`https://ui.tapra.tn/r/<name>.json`, base overridable at build time).
Primitives (`button`…) are bare registryDependencies resolving to the user's
own shadcn registry.

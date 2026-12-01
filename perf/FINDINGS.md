# TRACK 3 findings — worst-case matrix evidence for the parent

Ordered by severity. All numbers are from LIGHT validation runs
(non-canonical: machine under parallel load, production build stale) —
directionally reliable, treat magnitudes as approximate. The canonical pass
re-measures everything. Evidence lives in `ui/perf/light-*-report.json`.

---

## P0 — no code-splitting: every route ships every demo component

`/personas` (renders zero components) and `/orb` (heavy canvas demos)
transfer the **identical** 429 KiB initial JS. Chain of causation:

1. `src/lib/demos.ts` statically imports all 21 example modules into one
   client graph.
2. `src/components/home/mosaic.tsx` imports example modules directly too.
3. `DemoSections` is a single client component per page, but the shared
   module graph means Turbopack hoists everything into shared chunks:
   verified — `streamdown` (62 mentions), `shiki`, `transcript-viewer`,
   `subtitles-preview`, `ScrubBar`, `voice-picker` all live in
   `0zwpb-ya4t-wm.js` (252 KiB raw / 77 KiB wire) and `1xex484et5-y1.js`
   (499 KiB raw / 150 KiB wire), both loaded by every route.

**Cost on the cheap-android cell (measured, light):** 12.4–16.5 s to `load`
on slow-3G, 2.4–4.1 s to domcontentloaded. JS is the dominant byte cost of
the entire docs app for exactly the users who pay per megabyte.

**Suggested direction (NOT done — restructure, parent's call):** lazy-mount
demos (`next/dynamic` per example module keyed by slug, or make
`demosFor` an async per-slug import map), and audit whether streamdown/shiki
can defer behind demo visibility (IntersectionObserver). Target: initial JS
on `/personas` near the framework floor (~150–200 KiB), per-demo chunks
on demand. The budget ratchet in `budgets.json` is ready to be tightened
to whatever the canonical pass measures after the fix.

## P0 — streaming-demo render churn: 6–17 fps sustained, every device class

`/conversation` and `/response` sustain 12–17 fps on the unthrottled
baseline and collapse to 6–7 fps under 4–6× CPU throttle. Meanwhile the
canvas visualizer pages (`/orb`, `/voice-call`, `/live-waveform`,
`/bar-visualizer`, `/subtitles-preview`, `/transcript-viewer`) hold
**55–60 fps even under 6× throttle** — the registry's imperative-paint
architecture works; the demos that stream through React state do not.

Evidence of mechanism: main-thread long tasks are near-zero (1 task,
~50ms in 6s) yet frame cadence is 30–80ms — many sub-long-task renders,
never one blocking task. `/response` re-parses markdown every 28ms
(3 chars/tick); `/conversation` re-renders the message list every 45ms.
This is docs-demo cost, not shipped-component cost, but the docs are the
shop window and the matrix will keep failing the fps budget until it moves.

**Suggested direction:** chunked-append streaming in the demos (append
tokens in rAF-sized batches or larger intervals), `memo` the settled
message list in conversation, and consider streamdown's completed-block
memoization for response. Not done — examples are out of my scope.

## P1 — stale production build on :4200 missing `/studio` entirely

`/studio` returns 404 in the running build: `ui/.next` was built
2026-12-01 11:39; `src/app/studio/page.tsx` landed 11:45. The build's
`app-path-routes-manifest.json` has no `/studio` entry. Every matrix cell
flags it as a console-error violation (correctly — the harness catches
exactly this class of bug). **The canonical pass must rebuild and restart
the server first**; nothing else explains or excuses this one.

## P2 — post-load prefetch burn: 280 KiB on `/personas`

`<Link prefetch>` (default in the sidebar) pulls the shared demo chunks
post-load on any route missing them initially: measured +280 KiB post-load
on `/personas` (169 KiB initial + 280 KiB post = the same 449 KiB total
every other page pays upfront). Reported as the `+post` column, not yet
budgeted — prefetch tuning (`prefetch={false}` on sidebar links, or intent
prefetch per `docs/prefetching.md` in the main repo) is a decision for the
parent alongside the splitting work: once demos split per-page, prefetch
becomes per-page cheap automatically.

## P2 — no Save-Data adaptation anywhere

`grep` finds zero reads of `navigator.connection.saveData` or the
`Save-Data` header in `src/`. The `cheap-android+save-data` cell passes
robustness (zero errors) but the app does nothing for data-saver users:
same 429 KiB, same prefetch burn. Candidate cheap wins once splitting
lands: skip link prefetch under saveData, defer demo autoplay.

## RESOLVED in this track — paint loops never parked

`SubtitlesPreview` and `TranscriptViewer` rescheduled their rAF paint loop
unconditionally whenever a clock was bound — including frozen clocks
(static freeze demos, paused transports): 60fps + hundreds of callbacks
per 3s window per instance, forever, on every docs page that mounts them
(and the home mosaic). Fix: clock-freeze hibernation — when the position
hasn't advanced and no repaint is pending, the loop drops to a 250ms
`setTimeout` poll and re-engages rAF the first tick the clock moves.
Verified on a scratch dev server: paused demos now measure **0 fps /
0 callbacks** (fully parked); pressing play re-engages 60fps immediately
with karaoke highlighting intact (`data-lit`/`data-current` correct).
Files: `ui/src/components/ui/subtitles-preview.tsx`,
`ui/src/components/ui/transcript-viewer.tsx` — additive, contract-preserving
(same attributes, same first-paint-in-layout-effect semantics).
Home `/` still animates under reduced-motion via other components
(orb-card-demo state cycling and mosaic demo loops — example/home code,
out of scope): partially mitigated now, remainder is a finding folded
into P2-of-reduced-motion below.

## P3 — reduced-motion still animates on `/` and streaming demos

Under `prefers-reduced-motion`, the canvas components correctly freeze
(`useCanvasLoop` static frame — verified orb parks fully), but `/` still
beats at 60fps (two persistent rAF loops: orb-card-demo's state cycler and
mosaic-mounted demo loops), and `/conversation`/`/response` keep streaming
their simulations. These are demo/example/home files — out of my scope.
Direction: honor the media query in the demo streaming intervals and in
`orb-card-demo`'s cycling (matchMedia once, static end state when reduced).

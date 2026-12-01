# Worst-case matrix — perf harness for the users nobody tests for

Measured verification for the docs app's real audience: Tunisians on cheap
weak Android phones, small screens, old 720p Windows laptops, slow internet,
high latency. Engine in `matrix.mjs`, budgets in `budgets.json`, gate in
`../scripts/check-perf.mjs`.

## The canonical run

On an idle machine, production server already up (`next start -p 4200`):

```
node ui/scripts/check-perf.mjs --canonical
```

Sequential cells, all budgets enforced, exit 1 on any violation, report at
`ui/perf/last-report.json` marked canonical. Anything else — parallel jobs,
a busy machine — is validation-grade: machine-dependent numbers (timings,
fps, blocking time) become warnings, but machine-independent violations
(first-load JS bytes, console errors, horizontal overflow) still fail the
run. They do not care how busy the host is.

## Matrix

| cell | viewport | CPU | network | notes |
|---|---|---|---|---|
| `baseline` | 1280×800 | — | — | control group |
| `cheap-android` | 360×640 | 6× throttle | slow-3G (400kbps, 400ms) | the median Tunisian phone |
| `cheap-android+save-data` | 360×640 | 6× throttle | slow-3G + `Save-Data: on` | data-saver robustness |
| `old-laptop` | 1366×768 | 4× throttle | fast-3G (1.6Mbps, 150ms) | the 720p office laptop |
| `baseline+reduced-motion` | 1280×800 | — | — + reduced motion | accessibility robustness |

Routes: `/`, `/personas`, `/studio` plus every catalog component page.

## Per-measurement metrics

- **timings** — domcontentloaded / load / FCP from the navigation entry,
  ms since navigation start. dcl is the tap-response proxy.
- **tbt** — total blocking time: long-task durations beyond 50ms each,
  accumulated from navigation through the fps window, via a buffered
  PerformanceObserver installed by init script before any page code.
- **first-load JS** — deduped script resource bytes, transferSize = wire
  (compressed). Machine-independent: same on every host.
- **console/page errors** — always budgeted at zero.
- **horizontal overflow** — scrollWidth vs clientWidth at rest and after
  the animation window, worst offending elements named. Always zero.
- **fps** — compositor beats over a 3s window starting ~1.5s after load.
  Measured by patching `requestAnimationFrame` in an init script and
  counting unique callback timestamps (frame transitions), so N concurrent
  canvas loops read as one frame rate and a page that parks every loop
  reads `animated: false` instead of a fake 0 fps. On streaming-demo pages
  the window lands mid-stream by design: that is the sustained animation
  load a weak user actually sits in.
- **failed requests** — reported, not budgeted (infrastructure noise);
  `blob:` aborts are media teardown, filtered out.

## Semantics and traps (learned the hard way)

- **The mid-stream caveat**: streaming demos (`/conversation`, `/response`,
  `/transcript-viewer`…) animate for tens of seconds from load. The fps
  number is honest "during use" cost, not idle cost — an idle page parks
  and is exempt. Interpret low mid-stream fps as churn under sustained
  input, cross-checked against tbt: sub-50ms-per-frame re-render churn
  drops fps without registering long tasks.
- **CPU throttle is real**: verified 6× ≈ 5.7× on a JS spin benchmark.
  It only means anything on an idle host.
- **`Save-Data` cannot be CDP-emulated on headless Linux**: the header is
  added per-request and `navigator.connection.saveData` is forced true by
  init script. No registry component reads either today — the cell is a
  robustness gate (zero errors, zero overflow), not an adaptation test.
- **Cold cache per measurement**: every cell×route runs in a fresh browser
  context. First-load means first-load.
- **Parallel jobs corrupt timing**: `--jobs` exists for validation sweeps
  only. Never diff fps/tbt/timings from a parallel run against budgets as
  failures — the runner enforces that split automatically.

## Provisional budgets

`budgets.json` ships provisional numbers (light validation runs +
~25% headroom, documented in its `_meta`). The canonical pass replaces
them with measured values and the ratchet applies from then on: budgets
only tighten, loosening needs written justification in the diff.

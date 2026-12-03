/**
 * Worst-case matrix — the measurement engine.
 *
 * Measures the docs app the way the users nobody tests for experience it:
 * Tunisians on cheap weak Android phones (360×640, 6× CPU, slow 3G), old
 * 720p Windows laptops (1366×768, 4× CPU, fast 3G), against an untuned
 * baseline. Composable variants: saveData on, prefers-reduced-motion.
 *
 * Per route × cell:
 *   - navigation timings (domcontentloaded, load, FCP, LCP from the
 *     navigation entry — ms since navigation start)
 *   - long-task blocking time accumulated from navigation through the
 *     fps window (total blocking time proxy — what a tap fights against)
 *   - first-load JS wire bytes (deduped resource entries whose body is
 *     JavaScript, transferSize = compressed bytes on the wire)
 *   - console errors + page errors
 *   - horizontal overflow (scrollWidth vs clientWidth, with the worst
 *     offending elements named for the fixer)
 *   - compositor frame rate over a 3s window, measured by patching rAF in
 *     an init script — counts frame TRANSITIONS (unique timestamps), not
 *     callbacks, so N concurrent loops still read as one frame rate. Pages
 *     that park every canvas report animated=false rather than a fake 0fps.
 *
 * Engine only: this module measures and returns data. Budgets, diffs and
 * exit codes live in scripts/check-perf.mjs.
 */
/* eslint-disable no-underscore-dangle -- the window.__tapra* counters are the
   measurement contract: they are injected by the instrumented pages under
   test, and renaming them here means renaming them in the app's probes. */
// oxlint-disable-next-line no-absolute-path -- playwright lives in the parent repo's node_modules; the docs app does not depend on it (same pattern as check-studio.mjs)
import { chromium } from '/root/work/personal/tapra-website/node_modules/playwright/index.mjs';

/**
 * Network presets in CDP units: latency ms, throughput BYTES per second.
 * Bit rates documented: slow-3G ≈ 400kbps down / 400kbps up + 400ms RTT
 * (Chrome DevTools preset), fast-3G ≈ 1.6Mbps/750kbps + 150ms RTT.
 */
export const NETWORKS = {
  none: null,
  'slow-3g': {
    latency: 400,
    downloadThroughput: (400 * 1024) / 8,
    uploadThroughput: (400 * 1024) / 8
  },
  'fast-3g': {
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8
  }
};

export const PROFILES = {
  baseline: {
    label: 'baseline (1280×800, no throttle)',
    viewport: { width: 1280, height: 800 },
    cpuRate: 1,
    network: 'none',
    userAgent: undefined,
    hasTouch: false,
    deviceScaleFactor: 1,
    isMobile: false
  },
  'cheap-android': {
    label: 'cheap Android (360×640, 6× CPU, slow 3G)',
    viewport: { width: 360, height: 640 },
    cpuRate: 6,
    network: 'slow-3g',
    userAgent:
      'Mozilla/5.0 (Linux; Android 10; Infinix X682B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Mobile Safari/537.36',
    hasTouch: true,
    deviceScaleFactor: 2,
    isMobile: true
  },
  'old-laptop': {
    label: 'old laptop (1366×768, 4× CPU, fast 3G)',
    viewport: { width: 1366, height: 768 },
    cpuRate: 4,
    network: 'fast-3g',
    userAgent: undefined,
    hasTouch: false,
    deviceScaleFactor: 1,
    isMobile: false
  }
};

export const VARIANTS = {
  none: { label: '', reducedMotion: false, saveData: false },
  'save-data': { label: '+saveData', reducedMotion: false, saveData: true },
  'reduced-motion': { label: '+reduced-motion', reducedMotion: true, saveData: false }
};

/** Canonical cell set — what the full pass measures. */
export const CANONICAL_CELLS = [
  { profile: 'baseline', variant: 'none' },
  { profile: 'cheap-android', variant: 'none' },
  { profile: 'cheap-android', variant: 'save-data' },
  { profile: 'old-laptop', variant: 'none' },
  { profile: 'baseline', variant: 'reduced-motion' }
];

export const cellId = (cell) =>
  cell.variant === 'none' ? cell.profile : `${cell.profile}+${cell.variant}`;

/** Docs routes: every catalog page plus the standalone pages. */
export function enumerateRoutes(catalog) {
  const slugs = catalog.map((entry) => `/${entry.slug}`);
  return ['/', '/personas', '/studio', ...slugs];
}

/**
 * Init script: patch rAF before any page code so frame transitions are
 * counted library-agnostically, and expose a hook for later reads. Frames
 * count unique callback timestamps — the compositor beat — not callbacks.
 */
const RAF_PATCH = `(() => {
  const stats = { frames: 0, callbacks: 0, lastTs: null };
  const original = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) =>
    original((ts) => {
      stats.callbacks += 1;
      if (ts !== stats.lastTs) {
        stats.frames += 1;
        stats.lastTs = ts;
      }
      return cb(ts);
    });
  Object.defineProperty(window, '__tapraRafStats', { value: stats, configurable: true });
})();`;

/**
 * Long-task accounting: an init script so the observer is installed per
 * document, before page code — a buffered observer then covers the whole
 * navigation, including hydration. TBT here means time beyond the 50ms
 * long-task threshold, accumulated.
 */
const LONGTASK_PATCH = `(() => {
  window.__tapraLongTasks = { total: 0, count: 0 };
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__tapraLongTasks.total += Math.max(0, entry.duration - 50);
        window.__tapraLongTasks.count += 1;
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch { /* longtask unsupported: tbt stays zero-ish */ }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__tapraLcp = entry.startTime;
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch { /* lcp unsupported: stays undefined */ }
})();`;

/**
 * saveData cannot be emulated by CDP on headless Linux: inject it. The
 * NetworkInformation object may not exist before the first page script
 * touches it, so define on whatever prototype chain end is available —
 * navigator.connection if live, otherwise lazily never (the header still
 * goes out on every request, which is what servers key on).
 */
const SAVE_DATA_PATCH = `(() => {
  try {
    const target = navigator.connection
      ? Object.getPrototypeOf(navigator.connection)
      : null;
    if (target) {
      Object.defineProperty(target, 'saveData', { get: () => true, configurable: true });
    }
  } catch { /* best effort: the Save-Data request header is authoritative anyway */ }
})();`;

const FPS_WINDOW_MS = 3000;
/** Frames in the window at or below this count as parked, not animating. */
const PARKED_FRAME_THRESHOLD = 6;

/**
 * Measure one route in one cell. Owns its context (cold cache per
 * measurement — first-load means first-load), closes it before returning.
 * Never throws on a bad page: the failure becomes part of the measurement.
 */
export async function measureCell(browser, base, route, cell) {
  const profile = PROFILES[cell.profile];
  const variant = VARIANTS[cell.variant];
  if (!profile) throw new Error(`unknown profile: ${cell.profile}`);
  if (!variant) throw new Error(`unknown variant: ${cell.variant}`);

  const context = await browser.newContext({
    viewport: profile.viewport,
    userAgent: profile.userAgent,
    hasTouch: profile.hasTouch,
    deviceScaleFactor: profile.deviceScaleFactor,
    isMobile: profile.isMobile,
    reducedMotion: variant.reducedMotion ? 'reduce' : 'no-preference',
    extraHTTPHeaders: variant.saveData ? { 'Save-Data': 'on' } : {},
    bypassCSP: false
  });
  await context.addInitScript(RAF_PATCH);
  await context.addInitScript(LONGTASK_PATCH);
  if (variant.saveData) await context.addInitScript(SAVE_DATA_PATCH);

  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 300));
  });
  page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 300)));
  page.on('requestfailed', (request) => {
    /* blob: aborts are media-element teardown (the player revoking a source
       it still references), not network failures — never a defect signal. */
    if (!request.url().includes('favicon') && !request.url().startsWith('blob:')) {
      failedRequests.push(
        `${request.url().slice(0, 140)} :: ${request.failure()?.errorText ?? '?'}`
      );
    }
  });

  const result = {
    cell: cellId(cell),
    route,
    ok: true,
    timings: null,
    tbtMs: null,
    longTaskCount: null,
    jsBytes: null,
    jsPostLoadBytes: null,
    jsDecodedBytes: null,
    jsCount: null,
    totalBytes: null,
    consoleErrors,
    pageErrors,
    failedRequests,
    overflow: null,
    framesInWindow: null,
    callbacksInWindow: null,
    fps: null,
    animated: null,
    error: null
  };

  try {
    if (profile.cpuRate > 1 || profile.network !== 'none') {
      const cdp = await context.newCDPSession(page);
      if (profile.cpuRate > 1) {
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuRate });
      }
      const network = NETWORKS[profile.network];
      if (network) {
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', { offline: false, ...network });
      }
    }

    await page.goto(`${base}${route}`, { waitUntil: 'load', timeout: 60000 });
    /* First-load window: the load event plus settle time for post-load
       hydration imports. Real time, not throttled — the wall clock is what
       the user experiences. */
    await page.waitForTimeout(1500);

    const measured = await page.evaluate(() => {
      const navigation = performance.getEntriesByType('navigation')[0];
      const paints = performance.getEntriesByType('paint');
      const fcp = paints.find((entry) => entry.name === 'first-contentful-paint');
      const loadEnd = navigation?.loadEventEnd ?? 0;
      const seen = new Set();
      let jsBytes = 0;
      let jsPostLoadBytes = 0;
      let jsDecodedBytes = 0;
      let jsCount = 0;
      let totalBytes = 0;
      for (const entry of performance.getEntriesByType('resource')) {
        totalBytes += entry.transferSize;
        const isScript =
          entry.initiatorType === 'script' ||
          /\.(m?js)(\?|$)/.test(entry.name) ||
          (entry.initiatorType === 'link' && entry.name.includes('.js'));
        if (isScript && !seen.has(entry.name)) {
          seen.add(entry.name);
          /* First-load means what the initial render and hydration NEEDED:
             bytes arrived before the load event. Everything later —
             Link-prefetch of other routes chief among it — is data-plan
             burn on slow networks, counted separately, never hidden. */
          if (entry.responseEnd <= loadEnd) {
            jsBytes += entry.transferSize;
          } else {
            jsPostLoadBytes += entry.transferSize;
          }
          jsDecodedBytes += entry.encodedBodySize || entry.transferSize;
          jsCount += 1;
        }
      }
      return {
        timings: {
          domContentLoaded: Math.round(navigation?.domContentLoadedEventEnd ?? 0),
          load: Math.round(loadEnd),
          responseEnd: Math.round(navigation?.responseEnd ?? 0),
          firstContentfulPaint: fcp ? Math.round(fcp.startTime) : null,
          largestContentfulPaint:
            typeof window.__tapraLcp === 'number' ? Math.round(window.__tapraLcp) : null
        },
        jsBytes,
        jsPostLoadBytes,
        jsDecodedBytes,
        jsCount,
        totalBytes,
        longTasks: window.__tapraLongTasks ?? null
      };
    });

    result.timings = measured.timings;
    result.jsBytes = measured.jsBytes;
    result.jsPostLoadBytes = measured.jsPostLoadBytes;
    result.jsDecodedBytes = measured.jsDecodedBytes;
    result.jsCount = measured.jsCount;
    result.totalBytes = measured.totalBytes;

    /* Overflow at rest — the 360px question. */
    const overflowScan = async () =>
      page.evaluate(() => {
        const doc = document.documentElement;
        const excess = doc.scrollWidth - doc.clientWidth;
        if (excess <= 0) return { overflowing: false, excessPx: 0, offenders: [] };
        const offenders = [];
        for (const element of document.querySelectorAll('body *')) {
          const rect = element.getBoundingClientRect();
          const over = rect.right - doc.clientWidth;
          if (over > 1 && rect.width > 0) {
            const path = [];
            let node = element;
            while (node && node !== document.body && path.length < 4) {
              const slot = node.getAttribute?.('data-slot');
              const cls =
                typeof node.className === 'string' ? node.className.trim().split(/\s+/)[0] : '';
              path.unshift(
                `${node.tagName.toLowerCase()}${slot ? `[data-slot=${slot}]` : ''}${cls ? `.${cls}` : ''}`
              );
              node = node.parentElement;
            }
            offenders.push({
              path: path.join('>'),
              rightOver: Math.round(over),
              width: Math.round(rect.width)
            });
          }
          if (offenders.length >= 5) break;
        }
        return { overflowing: true, excessPx: excess, offenders };
      });

    result.overflow = await overflowScan();

    /* fps window: 3s of wall clock. Read the patched counters before and
       after; frames measure compositor beats inside the window. */
    const before = await page.evaluate(() => ({ ...window.__tapraRafStats }));
    await page.waitForTimeout(FPS_WINDOW_MS);
    const after = await page.evaluate(() => ({
      raf: { ...window.__tapraRafStats },
      longTasks: window.__tapraLongTasks ?? null
    }));

    const frames = after.raf.frames - before.frames;
    const callbacks = after.raf.callbacks - before.callbacks;
    result.framesInWindow = frames;
    result.callbacksInWindow = callbacks;
    result.fps = Math.round((frames / FPS_WINDOW_MS) * 1000 * 10) / 10;
    result.animated = frames > PARKED_FRAME_THRESHOLD;
    result.tbtMs = Math.round(measured.longTasks?.total ?? 0);
    result.longTaskCount = measured.longTasks?.count ?? 0;

    /* Late overflow: content that grew during animation/hydration. */
    const late = await overflowScan();
    if (
      late.overflowing &&
      (!result.overflow.overflowing || late.excessPx > result.overflow.excessPx)
    ) {
      result.overflow = late;
    }
  } catch (error) {
    result.ok = false;
    result.error = String(error).slice(0, 300);
  } finally {
    await context.close();
  }
  return result;
}

/**
 * Run a matrix: routes × cells. `parallel` is for non-canonical validation
 * only — CPU-throttled numbers are only honest when the machine is idle and
 * one cell runs at a time.
 */
export async function runMatrix({ base, routes, cells, parallel = 1, onProgress }) {
  const browser = await chromium.launch();
  const jobs = [];
  for (const cell of cells) {
    for (const route of routes) {
      jobs.push({ cell, route });
    }
  }
  const results = [];
  let index = 0;
  async function worker() {
    while (index < jobs.length) {
      const job = jobs[index];
      index += 1;
      const startedAt = Date.now();
      const result = await measureCell(browser, base, job.route, job.cell);
      result.durationMs = Date.now() - startedAt;
      results.push(result);
      onProgress?.(result, results.length, jobs.length);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, parallel) }, () => worker()));
  await browser.close();
  results.sort((a, b) =>
    a.cell === b.cell ? a.route.localeCompare(b.route) : a.cell.localeCompare(b.cell)
  );
  return results;
}

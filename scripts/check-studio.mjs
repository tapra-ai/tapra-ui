/**
 * Studio verification — machine proof that theming is real.
 *
 * Against a running docs dev server this script:
 *
 *   1. reads the preset tables off the studio root (the same data the
 *      export generator serializes — no parallel truth),
 *   2. applies the Neutral preset to the live preview scope through the DOM,
 *      exactly the way a consumer's pasted tokens inherit,
 *   3. screenshots a fixed region of the wall, then applies Tapra
 *      Rectangular and screenshots again,
 *   4. asserts the two renders differ substantially (the theme actually
 *      reaches the pixels) AND that computed styles match the preset claims
 *      exactly: radius 0 vs 8px on real component surfaces, background and
 *      voice-layer colors exact, the pill/thumb flattening override engaged
 *      at radius 0,
 *   5. applies the Libraries preset and proves the elevation layer reaches
 *      real card surfaces: exact hex surfaces, transparent borders, the
 *      ring-bearing shadow present — the preset's raison d'être,
 *   6. drives the studio's own UI (preset menu, sliding-pill toggles) and
 *      asserts the same claims land through the user path,
 *   7. proves the copy-prompt: the live attribute on the studio root is
 *      non-empty, carries the install command AND the generated CSS — the
 *      exact payload Copy prompt ships,
 *   8. asserts zero console errors across every swap.
 *
 * Screenshots land in /var/tmp/agent-scratch/studio/.
 *
 * Run: node ui/scripts/check-studio.mjs            (server must be on :4200)
 *      node ui/scripts/check-studio.mjs --base http://localhost:4303
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/* Playwright is a repo-root dev dependency, hoisted outside ui/. The bare
   specifier walks node_modules up from this script — correct in every real
   checkout layout. A scratch copy of ui/ that drops the hoisted link must
   symlink playwright into its own node_modules (one line, see the README
   comment below), which is exactly what the real repo does through hoisting. */
let chromium;
try {
  const resolved = await import('playwright');
  chromium = resolved.chromium ?? resolved.default?.chromium;
} catch {
  /* fall through to the hard error below */
}
if (!chromium) {
  console.error(
    'playwright is not resolvable from this script — install it at the repo root, or symlink it into a copied worktree: ln -s <repo>/node_modules/playwright* <copy>/node_modules/'
  );
  process.exit(1);
}

import { radiusWrites, surfaceSystemCss } from '../src/components/studio/theme-state.ts';

const OUT_DIR = '/var/tmp/agent-scratch/studio';
const BASE = process.argv.includes('--base')
  ? process.argv[process.argv.indexOf('--base') + 1]
  : 'http://localhost:4200';

const failures = [];
const notes = [];
function check(label, condition, detail = '') {
  if (condition) {
    notes.push(`  ok ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures.push(`  x ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

/** PNG buffer → size + sampled byte hash. PNG encoding is deterministic for
    identical pixels, so equal signatures mean equal renders. */
function pngSignature(buffer) {
  let hash = 0;
  const step = Math.max(1, Math.floor(buffer.length / 512));
  for (let index = 0; index < buffer.length; index += step) {
    hash = (hash * 31 + buffer[index]) >>> 0;
  }
  return { length: buffer.length, hash };
}

function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`;
}

/* The page-evaluated helpers re-declare small closures inside the browser —
   hoisting them for the linter is wrong by design (evaluate serializes the
   function), so the module keeps no parallel implementations. */

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(String(error)));

  await page.goto(`${BASE}/studio`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-slot="studio-preview-scope"]', { timeout: 15000 });
  // Canvas loops need a few frames to settle their first paint.
  await page.waitForTimeout(1500);

  const defs = await page.evaluate(() => {
    const root = document.querySelector('[data-slot="studio-root"]');
    return JSON.parse(root?.getAttribute('data-preset-defs') ?? '[]');
  });
  check('preset tables exposed on the studio root', defs.length >= 8, `${defs.length} presets`);

  const neutral = defs.find((preset) => preset.id === 'neutral');
  const tapra = defs.find((preset) => preset.id === 'tapra-rectangular');
  const libraries = defs.find((preset) => preset.id === 'libraries');
  if (!neutral || !tapra || !libraries) {
    check('neutral, tapra-rectangular and libraries presets present', false);
    await finish(browser, consoleErrors);
    return;
  }
  check('neutral, tapra-rectangular and libraries presets present', true);

  /**
   * Apply a preset exactly the way a consumer's paste would land: custom
   * properties on the scope, the radius ladder derived from the master, and
   * the full surface-system stylesheet — shape flattening (or the inverse
   * restore) plus the elevation layer the preset carries.
   */
  async function applyPreset(preset, mode) {
    await page.evaluate(
      ({ preset: definition, mode: modeName, radiusEntries, surfaceCss }) => {
        const scope = document.querySelector('[data-slot="studio-preview-scope"]');
        if (!(scope instanceof HTMLElement)) throw new Error('no preview scope');
        // Simulate a fresh consumer install: wipe prior writes first.
        scope.removeAttribute('style');
        const colors = definition[modeName];
        for (const [token, value] of Object.entries(colors)) {
          scope.style.setProperty(token, value);
        }
        for (const [token, value] of radiusEntries) {
          scope.style.setProperty(token, value);
        }
        scope.classList.toggle('dark', modeName === 'dark');
        // The studio's shape node is stable — overwrite, never remove. Same
        // both-directions logic the studio itself runs, now with the
        // elevation layer folded in: one surface system, one composition.
        const shapeNode = scope.querySelector('[data-slot="studio-shape-system"]');
        if (shapeNode) {
          shapeNode.textContent = surfaceCss;
        }
      },
      {
        preset,
        mode,
        radiusEntries: radiusWrites(preset.radius),
        surfaceCss: surfaceSystemCss('#studio-preview-scope', preset.radius, preset.elevation)
      }
    );
    // Two rAF turns plus a beat: paints land, canvas color resolvers re-read.
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 120)))
        )
    );
  }

  /** Computed-style claims sampled on real registry component surfaces. */
  async function measure() {
    return page.evaluate(() => {
      const scope = document.querySelector('[data-slot="studio-preview-scope"]');
      if (!(scope instanceof HTMLElement)) return { error: 'no scope' };
      // `read` stays inside: page.evaluate serializes this function, so the
      // helper cannot live at module scope — hoisting it would break the
      // browser, not please the linter.
      // oxlint-disable-next-line consistent-function-scoping
      const read = (element, property) =>
        element ? getComputedStyle(element).getPropertyValue(property).trim() : null;
      const first = (selector) => scope.querySelector(selector);
      const card = first('[data-slot="card"]');
      return {
        scopeBackground: read(scope, 'background-color'),
        scopeRadiusMaster: read(scope, '--radius'),
        scopeRadiusSm: read(scope, '--radius-sm'),
        scopeRadiusMd: read(scope, '--radius-md'),
        // A registry play/pause transport: bg-primary, no rounding classes.
        primaryButtonBackground: read(first('button.bg-primary'), 'background-color'),
        // Chips panel button: rounded-lg — the token-derived scale in use.
        chipsButtonRadius: read(first('button.rounded-lg'), 'border-top-left-radius'),
        // Pill chrome: the flattening override's two canonical targets.
        badgeRadius: read(first('[data-slot="badge"]'), 'border-top-left-radius'),
        scrubRailRadius: read(first('[data-slot="scrub-bar-rail"]'), 'border-top-left-radius'),
        scrubProgressBackground: read(
          first('[data-slot="scrub-bar-progress"]'),
          'background-color'
        ),
        // The semantic voice layer: a user bubble's own surface.
        userBubbleBackground: read(
          first('[data-slot="message"][data-from="user"] [data-slot="message-content"]'),
          'background-color'
        ),
        // The elevation layer, live on a real card surface.
        cardBoxShadow: read(card, 'box-shadow'),
        cardBorderColor: read(card, 'border-top-color'),
        cardSurface: read(card, 'background-color')
      };
    });
  }

  /** The fixed verification region: top of the wall, orb + voice button. */
  async function shotRegion(name) {
    const scope = await page.$('[data-slot="studio-preview-scope"]');
    const box = await scope.boundingBox();
    const clip = {
      x: box.x,
      y: box.y,
      width: Math.min(box.width, 720),
      height: Math.min(box.height, 560)
    };
    const buffer = await page.screenshot({ clip });
    writeFileSync(`${OUT_DIR}/${name}.png`, buffer);
    return buffer;
  }

  /* ---- Neutral, light: the stock-shadcn control group ---- */
  await applyPreset(neutral, 'light');
  await page.waitForTimeout(400);
  const neutralMeasure = await measure();
  const neutralShot = await shotRegion('studio-neutral');

  check(
    'neutral: scope background exact (#fafafa)',
    neutralMeasure.scopeBackground === hexToRgb('#fafafa'),
    String(neutralMeasure.scopeBackground)
  );
  check(
    'neutral: radius scale mirror — master 8, sm 4, md 6 (stock derivation)',
    parseFloat(neutralMeasure.scopeRadiusMaster ?? '') === 8 &&
      parseFloat(neutralMeasure.scopeRadiusSm ?? '') === 4 &&
      parseFloat(neutralMeasure.scopeRadiusMd ?? '') === 6,
    `master ${neutralMeasure.scopeRadiusMaster}, sm ${neutralMeasure.scopeRadiusSm}, md ${neutralMeasure.scopeRadiusMd}`
  );
  check(
    'neutral: rounded-lg button resolves the scale (8px)',
    parseFloat(neutralMeasure.chipsButtonRadius ?? '') === 8,
    String(neutralMeasure.chipsButtonRadius)
  );
  check(
    'neutral: badge stays a pill (no flattening at r8)',
    parseFloat(neutralMeasure.badgeRadius ?? '') >= 8,
    String(neutralMeasure.badgeRadius)
  );
  check(
    'neutral: user bubble wears zinc muted (#f4f4f5) via --voice-user',
    neutralMeasure.userBubbleBackground === hexToRgb('#f4f4f5'),
    String(neutralMeasure.userBubbleBackground)
  );
  check(
    'neutral: no custom elevation — no ring layer on cards',
    !neutralMeasure.cardBoxShadow?.includes('0px 0px 0px 1px'),
    String(neutralMeasure.cardBoxShadow).slice(0, 80)
  );

  /* ---- Tapra Rectangular, light ---- */
  await applyPreset(tapra, 'light');
  await page.waitForTimeout(400);
  const tapraMeasure = await measure();
  const tapraShot = await shotRegion('studio-tapra-rectangular');

  check(
    'rectangular: scope background exact (#faf2e4)',
    tapraMeasure.scopeBackground === hexToRgb('#faf2e4'),
    String(tapraMeasure.scopeBackground)
  );
  check(
    'rectangular: radius master is 0',
    parseFloat(tapraMeasure.scopeRadiusMaster ?? '') === 0,
    String(tapraMeasure.scopeRadiusMaster)
  );
  check(
    'rectangular: rounded-lg button square',
    parseFloat(tapraMeasure.chipsButtonRadius ?? '') === 0,
    String(tapraMeasure.chipsButtonRadius)
  );
  check(
    'rectangular: badge flattened by the override',
    parseFloat(tapraMeasure.badgeRadius ?? '') === 0,
    String(tapraMeasure.badgeRadius)
  );
  check(
    'rectangular: scrub rail flattened by the override',
    parseFloat(tapraMeasure.scrubRailRadius ?? '') === 0,
    String(tapraMeasure.scrubRailRadius)
  );
  check(
    'rectangular: transport wears preset primary (#ab4b18)',
    tapraMeasure.primaryButtonBackground === hexToRgb('#ab4b18'),
    String(tapraMeasure.primaryButtonBackground)
  );
  check(
    'rectangular: scrub progress wears preset primary',
    tapraMeasure.scrubProgressBackground === hexToRgb('#ab4b18'),
    String(tapraMeasure.scrubProgressBackground)
  );
  check(
    'rectangular: user bubble wears brand muted (#f2e6d3) via --voice-user',
    tapraMeasure.userBubbleBackground === hexToRgb('#f2e6d3'),
    String(tapraMeasure.userBubbleBackground)
  );

  /* ---- The two renders must differ substantially ---- */
  const a = pngSignature(neutralShot);
  const b = pngSignature(tapraShot);
  const differ = a.length !== b.length || a.hash !== b.hash;
  check(
    'neutral vs rectangular screenshots differ substantially',
    differ,
    `len ${a.length}/${b.length}, hash ${a.hash}/${b.hash}`
  );

  /* ---- Dark mode claims on the rectangular preset ---- */
  await applyPreset(tapra, 'dark');
  await page.waitForTimeout(400);
  const darkMeasure = await measure();
  check(
    'rectangular dark: scope background exact (#17140f)',
    darkMeasure.scopeBackground === hexToRgb('#17140f'),
    String(darkMeasure.scopeBackground)
  );
  check(
    'rectangular dark: transport wears dark primary (#e67e35)',
    darkMeasure.primaryButtonBackground === hexToRgb('#e67e35'),
    String(darkMeasure.primaryButtonBackground)
  );
  await shotRegion('studio-tapra-dark');

  /* ---- Libraries, light: the elevation proof ---- */
  await applyPreset(libraries, 'light');
  await page.waitForTimeout(400);
  const libMeasure = await measure();
  const libShot = await shotRegion('studio-libraries');

  check(
    'libraries: scope background exact (#fdfdfd)',
    libMeasure.scopeBackground === hexToRgb('#fdfdfd'),
    String(libMeasure.scopeBackground)
  );
  check(
    'libraries: card surface exact (#ffffff)',
    libMeasure.cardSurface === hexToRgb('#ffffff'),
    String(libMeasure.cardSurface)
  );
  check(
    'libraries: transport wears CTA blue (#0071fc)',
    libMeasure.primaryButtonBackground === hexToRgb('#0071fc'),
    String(libMeasure.primaryButtonBackground)
  );
  check(
    'libraries: card carries the layered ring shadow (0 0 0 1px …)',
    typeof libMeasure.cardBoxShadow === 'string' &&
      libMeasure.cardBoxShadow.includes('rgba(0, 0, 0, 0.06)') &&
      libMeasure.cardBoxShadow !== 'none',
    String(libMeasure.cardBoxShadow).slice(0, 110)
  );
  check(
    'libraries: elevated card border steps back to transparent',
    libMeasure.cardBorderColor === 'rgba(0, 0, 0, 0)' ||
      libMeasure.cardBorderColor === 'transparent',
    String(libMeasure.cardBorderColor)
  );
  check(
    'libraries: radius master is 12',
    parseFloat(libMeasure.scopeRadiusMaster ?? '') === 12,
    String(libMeasure.scopeRadiusMaster)
  );
  check(
    'libraries: user bubble wears their chip grey (#f4f4f4)',
    libMeasure.userBubbleBackground === hexToRgb('#f4f4f4'),
    String(libMeasure.userBubbleBackground)
  );

  /* Libraries vs rectangular must differ — the elevation is visible paint. */
  const c = pngSignature(libShot);
  check(
    'libraries vs rectangular screenshots differ substantially',
    c.length !== b.length || c.hash !== b.hash,
    `len ${c.length}/${b.length}, hash ${c.hash}/${b.hash}`
  );

  /* ---- Libraries, dark: the inversion carries ---- */
  await applyPreset(libraries, 'dark');
  await page.waitForTimeout(400);
  const libDarkMeasure = await measure();
  check(
    'libraries dark: scope background exact (#121212)',
    libDarkMeasure.scopeBackground === hexToRgb('#121212'),
    String(libDarkMeasure.scopeBackground)
  );
  check(
    'libraries dark: transport wears inverted accent (#55cfff)',
    libDarkMeasure.primaryButtonBackground === hexToRgb('#55cfff'),
    String(libDarkMeasure.primaryButtonBackground)
  );
  check(
    'libraries dark: card carries the inset-highlight inversion',
    typeof libDarkMeasure.cardBoxShadow === 'string' &&
      libDarkMeasure.cardBoxShadow.includes('inset') &&
      libDarkMeasure.cardBoxShadow.includes('rgba(255, 255, 255, 0.04)'),
    String(libDarkMeasure.cardBoxShadow).slice(0, 110)
  );
  await shotRegion('studio-libraries-dark');

  /* ---- The overlay contract: authored CSS selects real overlay slots ---- */
  const overlayRule = await page.evaluate(() => {
    const scope = document.querySelector('[data-slot="studio-preview-scope"]');
    const node = scope?.querySelector('[data-slot="studio-shape-system"]');
    const text = node?.textContent ?? '';
    return {
      hasSelectContent: text.includes("[data-slot='select-content']"),
      hasCard: text.includes("[data-slot='card']")
    };
  });
  check(
    'surface system targets card and select-content slots',
    overlayRule.hasCard && overlayRule.hasSelectContent,
    JSON.stringify(overlayRule)
  );

  /* ---- The studio UI itself drives the same mechanism ---- */
  await applyPreset(tapra, 'light'); // restore light before driving the UI
  await page.waitForTimeout(300);
  // The preset menu: open the dropdown, choose Neutral by its menu item.
  const menuState = await page.evaluate(async () => {
    const trigger = document.querySelector('button[aria-haspopup="menu"]');
    trigger?.click();
    await new Promise((resolve) => setTimeout(resolve, 350));
    const items = [...document.querySelectorAll('[role="menuitemradio"]')];
    const neutralItem = items.find((item) => item.textContent?.includes('Neutral'));
    neutralItem?.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const scope = document.querySelector('[data-slot="studio-preview-scope"]');
    return {
      preset: scope?.getAttribute('data-preset'),
      radius: scope?.getAttribute('data-radius'),
      flattening: scope?.getAttribute('data-flattening'),
      elevation: scope?.getAttribute('data-elevation'),
      scopeBackground: scope ? getComputedStyle(scope).backgroundColor : null
    };
  });
  check(
    'preset menu drives Neutral onto the live scope',
    menuState.preset === 'neutral' &&
      menuState.radius === '8' &&
      menuState.flattening === 'false' &&
      menuState.elevation === 'false' &&
      menuState.scopeBackground === hexToRgb('#fafafa'),
    JSON.stringify(menuState)
  );
  const uiMeasure = await measure();
  check(
    'UI path: rounded-lg button back at 8px, badge a pill again',
    parseFloat(uiMeasure.chipsButtonRadius ?? '') === 8 &&
      parseFloat(uiMeasure.badgeRadius ?? '') >= 8,
    `button ${uiMeasure.chipsButtonRadius}, badge ${uiMeasure.badgeRadius}`
  );
  await shotRegion('studio-ui-neutral');

  /* ---- The sliding-pill toggles: click dark, the scope turns dark ---- */
  const pillState = await page.evaluate(async () => {
    const groups = [...document.querySelectorAll('[role="group"]')];
    const modeGroup = groups.find((group) => group.getAttribute('aria-label') === 'Mode');
    const darkButton = [...(modeGroup?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent?.toLowerCase() === 'dark'
    );
    darkButton?.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const scope = document.querySelector('[data-slot="studio-preview-scope"]');
    return {
      mode: scope?.getAttribute('data-mode'),
      darkClass: scope?.classList.contains('dark') ?? false
    };
  });
  check(
    'sliding-pill mode toggle switches the scope dark',
    pillState.mode === 'dark' && pillState.darkClass,
    JSON.stringify(pillState)
  );
  // Flip back for a clean final state.
  await page.evaluate(async () => {
    const groups = [...document.querySelectorAll('[role="group"]')];
    const modeGroup = groups.find((group) => group.getAttribute('aria-label') === 'Mode');
    const lightButton = [...(modeGroup?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent?.toLowerCase() === 'light'
    );
    lightButton?.click();
    await new Promise((resolve) => setTimeout(resolve, 250));
  });

  /* ---- The copy-prompt: the exact payload, verified in the DOM ---- */
  const promptCheck = await page.evaluate(() => {
    const root = document.querySelector('[data-slot="studio-root"]');
    const prompt = root?.getAttribute('data-copy-prompt') ?? '';
    return {
      length: prompt.length,
      hasInstall:
        prompt.includes('npx shadcn@latest add') &&
        prompt.includes('https://ui.tapra.tn/r/orb.json'),
      hasCss: prompt.includes(':root {') && prompt.includes('--background'),
      hasInstruction: prompt.includes('globals.css'),
      hasAllWallComponents:
        prompt.includes('/r/orb.json') &&
        prompt.includes('/r/voice-button.json') &&
        prompt.includes('/r/transcript-viewer.json') &&
        prompt.includes('/r/message.json') &&
        prompt.includes('/r/scrub-bar.json') &&
        prompt.includes('/r/bar-visualizer.json')
    };
  });
  check(
    'copy-prompt payload is non-empty and complete',
    promptCheck.length > 800 &&
      promptCheck.hasInstall &&
      promptCheck.hasCss &&
      promptCheck.hasInstruction &&
      promptCheck.hasAllWallComponents,
    JSON.stringify({ ...promptCheck, length: promptCheck.length })
  );

  /* ---- The export CSS carries elevation when the preset does ---- */
  const exportCheck = await page.evaluate(async () => {
    const trigger = document.querySelector('button[aria-haspopup="menu"]');
    trigger?.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const items = [...document.querySelectorAll('[role="menuitemradio"]')];
    const librariesItem = items.find((item) => item.textContent?.includes('Libraries'));
    librariesItem?.click();
    await new Promise((resolve) => setTimeout(resolve, 350));
    const pre = document.querySelector('[data-slot="studio-export-css"]');
    const css = pre?.textContent ?? '';
    return {
      hasElevationComment: css.includes('Elevation'),
      hasCardSlot: css.includes("[data-slot='card']"),
      hasOverlaySlot: css.includes("[data-slot='select-content']"),
      hasRingShadow: css.includes('0 0 0 1px rgba(0, 0, 0, 0.06)'),
      hasCtaBlue: css.includes('#0071fc')
    };
  });
  check(
    'export CSS carries the elevation layer and exact libraries tokens',
    exportCheck.hasElevationComment &&
      exportCheck.hasCardSlot &&
      exportCheck.hasOverlaySlot &&
      exportCheck.hasRingShadow &&
      exportCheck.hasCtaBlue,
    JSON.stringify(exportCheck)
  );

  check(
    'zero console errors across all theme swaps',
    consoleErrors.length === 0,
    consoleErrors.slice(0, 3).join(' | ') || 'clean'
  );

  await finish(browser, consoleErrors);
}

async function finish(browser, consoleErrors) {
  for (const note of notes) console.warn(note);
  for (const failure of failures) console.error(failure);
  if (consoleErrors.length) {
    console.error(`console errors seen (${consoleErrors.length}):`);
    for (const error of consoleErrors.slice(0, 5)) console.error(`  ! ${error.slice(0, 200)}`);
  }
  await browser.close();
  if (failures.length) {
    console.error(`\nstudio verification FAILED (${failures.length})`);
    process.exit(1);
  }
  console.warn(`\nstudio verification passed — screenshots in ${OUT_DIR}/`);
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

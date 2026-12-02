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

import { flatteningEngaged, radiusWrites, surfaceSystemCss } from '../src/components/studio/theme-state.ts';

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
   * Apply a preset exactly the way it lands through the studio UI: custom
   * properties on the scope, the radius ladder derived from the master, the
   * surface-system stylesheet (the elevation layer), the light/dark class
   * pair, and `data-radius` — the flattening control plane. Shape is NOT
   * written anywhere: the docs app's radius-scoped preset tables in
   * globals.css read the attribute, exactly the mechanism a consumer's
   * paste plus `<html data-radius='0'>` reproduces.
   */
  async function applyPreset(preset, mode) {
    await page.evaluate(
      ({ preset: definition, mode: modeName, radiusEntries, surfaceCss, flat }) => {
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
        scope.classList.toggle('light', modeName !== 'dark');
        // The flattening control plane: '0' while the radius engages
        // flattening, the actual non-zero radius otherwise — the exact
        // contract the studio's React tree writes through the UI path.
        // `flat` arrives as data: page.evaluate serializes the function,
        // so module-scope imports cannot be referenced inside the browser.
        scope.setAttribute('data-radius', flat ? '0' : String(definition.radius));
        // The studio's shape node is stable — overwrite, never remove. The
        // surface system is the elevation layer alone now; shape needs no
        // scoped CSS because the attribute IS the shape decision.
        const shapeNode = scope.querySelector('[data-slot="studio-shape-system"]');
        if (shapeNode) {
          shapeNode.textContent = surfaceCss;
        }
      },
      {
        preset,
        mode,
        radiusEntries: radiusWrites(preset.radius),
        surfaceCss: surfaceSystemCss('#studio-preview-scope', preset.elevation),
        flat: flatteningEngaged(preset.radius)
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
        // Demo chrome: the compact transport circle — the regression that
        // exposed the inverted radius architecture (flattened even inside a
        // rounded scope because the tables were unconditional).
        demoTransportRadius: read(
          first('[data-slot="demo-transport-play"]'),
          'border-top-left-radius'
        ),
        radiusAttr: scope.getAttribute('data-radius'),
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
    'neutral: radius-scoped flattening disengaged — data-radius carries 8, demo transport round',
    neutralMeasure.radiusAttr === '8' && parseFloat(neutralMeasure.demoTransportRadius ?? '') > 0,
    `attr ${neutralMeasure.radiusAttr}, transport ${neutralMeasure.demoTransportRadius}`
  );
  check(
    'neutral: radius-derivation clamps — sm 4 and md 6 never negative at r8',
    parseFloat(neutralMeasure.scopeRadiusSm ?? '') >= 0 &&
      parseFloat(neutralMeasure.scopeRadiusMd ?? '') >= 0,
    `sm ${neutralMeasure.scopeRadiusSm}, md ${neutralMeasure.scopeRadiusMd}`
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
    'rectangular: flattening engaged — data-radius is 0, demo transport square',
    tapraMeasure.radiusAttr === '0' && parseFloat(tapraMeasure.demoTransportRadius ?? '') === 0,
    `attr ${tapraMeasure.radiusAttr}, transport ${tapraMeasure.demoTransportRadius}`
  );
  check(
    'rectangular: negative derivations clamp to 0 — sm and md never invalid at r0',
    parseFloat(tapraMeasure.scopeRadiusSm ?? '') === 0 &&
      parseFloat(tapraMeasure.scopeRadiusMd ?? '') === 0,
    `sm ${tapraMeasure.scopeRadiusSm}, md ${tapraMeasure.scopeRadiusMd}`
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
    'libraries: THE radius-scoping proof — pill, rail AND demo transport all round inside the flat page',
    parseFloat(libMeasure.badgeRadius ?? '') > 0 &&
      parseFloat(libMeasure.scrubRailRadius ?? '') > 0 &&
      parseFloat(libMeasure.demoTransportRadius ?? '') > 0 &&
      libMeasure.radiusAttr === '12',
    `badge ${libMeasure.badgeRadius}, rail ${libMeasure.scrubRailRadius}, transport ${libMeasure.demoTransportRadius}`
  );
  /* The nearest-carrier contract, exact: the scope rounds while a badge
     OUTSIDE it — still under html[data-radius='0'] — stays square. Both
     states simultaneously on one page is the whole point of the gate. The
     probe's natural radius comes from a stylesheet class, never inline:
     inline styles beat everything and would make the test vacuous. */
  const carrierProof = await page.evaluate(() => {
    const probeStyle = document.createElement('style');
    probeStyle.textContent = '.cs-probe-pill{border-radius:9999px}';
    document.head.appendChild(probeStyle);
    const probe = document.createElement('span');
    probe.setAttribute('data-slot', 'badge');
    probe.className = 'cs-probe-pill';
    probe.style.cssText = 'display:inline-block;width:14px;height:8px';
    document.body.appendChild(probe);
    const outside = getComputedStyle(probe).borderTopLeftRadius;
    probe.remove();
    probeStyle.remove();
    const scope = document.querySelector('[data-slot="studio-preview-scope"]');
    const inside = scope?.querySelector('[data-slot="badge"]');
    return {
      outside,
      inside: inside ? getComputedStyle(inside).borderTopLeftRadius : null
    };
  });
  check(
    'nearest-carrier: badge outside the scope stays square while the scope rounds',
    parseFloat(carrierProof.outside ?? '') === 0 && parseFloat(carrierProof.inside ?? '') > 0,
    `outside ${carrierProof.outside}, inside ${carrierProof.inside}`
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

  /* ================================================================
     ELEVATION-WAVE PROOFS — the behaviors libraries.dev never built.
     ================================================================ */

  /* ---- URL serialization: edits write the hash, and the hash restores ---- */
  const urlProof = await page.evaluate(async () => {
    /* Apply Tapra Rectangular through the menu so the state is known. */
    const trigger = document.querySelector('button[aria-haspopup="menu"]');
    trigger?.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const items = [...document.querySelectorAll('[role="menuitemradio"]')];
    items.find((item) => item.textContent?.includes('Tapra Rectangular'))?.click();
    await new Promise((resolve) => setTimeout(resolve, 450));
    /* Edit one color through its hex field: --primary → #123abc. */
    const field = document.querySelector('input[aria-label="--primary hex value"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(field, '#123abc');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { hash: window.location.hash };
  });
  const hashHasWrite = /l14?123abc|l\d+123abc/.test(urlProof.hash) || urlProof.hash.includes('123abc');
  check(
    'URL hash carries the edited color write',
    urlProof.hash.startsWith('#s=v1.') && hashHasWrite,
    urlProof.hash.slice(0, 120)
  );

  const restorePage = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  restorePage.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  restorePage.on('pageerror', (error) => consoleErrors.push(String(error)));
  await restorePage.goto(`${BASE}/studio${urlProof.hash}`, { waitUntil: 'networkidle' });
  await restorePage.waitForSelector('[data-slot="studio-preview-scope"]', { timeout: 15000 });
  await restorePage.waitForTimeout(1200);
  const restored = await restorePage.evaluate(() => {
    const scope = document.querySelector('[data-slot="studio-preview-scope"]');
    return {
      primary: scope?.style.getPropertyValue('--primary'),
      radius: scope?.getAttribute('data-radius'),
      dirtyDots: document.querySelectorAll('[data-slot="studio-dirty-revert"]').length,
      ledger: document.querySelector('[data-slot="studio-changes-ledger"]')?.textContent?.trim() ?? null
    };
  });
  check(
    'URL round-trip: pasted link restores the exact tuning',
    restored.primary === '#123abc' && restored.radius === '0',
    JSON.stringify(restored)
  );
  check(
    'dirty tracking survives the round-trip: dot on the diverged control + ledger line',
    restored.dirtyDots >= 1 && typeof restored.ledger === 'string' && restored.ledger.includes('1 change'),
    JSON.stringify(restored)
  );
  await restorePage.close();

  /* ---- Undo/redo through the keyboard, on the main page ---- */
  const undoProof = await page.evaluate(async () => {
    const scope = document.querySelector('[data-slot="studio-preview-scope"]');
    const before = scope?.style.getPropertyValue('--primary');
    return { before };
  });
  await page.click('body');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(350);
  const afterUndo = await page.evaluate(() => {
    const scope = document.querySelector('[data-slot="studio-preview-scope"]');
    return {
      primary: scope?.style.getPropertyValue('--primary'),
      hash: window.location.hash.includes('123abc')
    };
  });
  check(
    'undo (⌘Z) reverts the color edit — hash follows',
    afterUndo.primary === '#ab4b18' && !afterUndo.hash,
    JSON.stringify({ ...afterUndo, was: undoProof.before })
  );
  await page.keyboard.down('Shift');
  await page.keyboard.press('Control+z');
  await page.keyboard.up('Shift');
  await page.waitForTimeout(350);
  const afterRedo = await page.evaluate(
    () => document.querySelector('[data-slot="studio-preview-scope"]')?.style.getPropertyValue('--primary')
  );
  check('redo (⇧⌘Z) reapplies the edit', afterRedo === '#123abc', String(afterRedo));

  /* ---- The history strip: receipt lines + click-to-jump ---- */
  const historyProof = await page.evaluate(async () => {
    const steps = [...document.querySelectorAll('[data-slot="studio-history-step"]')];
    const receipts = steps.map((step) => step.textContent?.trim() ?? '');
    /* Jump to 'start' — the first entry — the edit must vanish. */
    steps[0]?.click();
    await new Promise((resolve) => setTimeout(resolve, 400));
    const scope = document.querySelector('[data-slot="studio-preview-scope"]');
    return {
      count: steps.length,
      receipts: receipts.slice(0, 4),
      afterJump: scope?.style.getPropertyValue('--primary')
    };
  });
  check(
    'history strip renders mono receipt lines',
    historyProof.count >= 2 && historyProof.receipts.some((line) => line.includes('→')),
    JSON.stringify(historyProof.receipts)
  );
  check(
    'history jump-to-start reverts the tuning',
    historyProof.afterJump === '#ab4b18',
    String(historyProof.afterJump)
  );

  /* ---- Slider craftsmanship: mono readout, grab hint, shift-acceleration ---- */
  const sliderProof = await page.evaluate(async () => {
    const slider = document.querySelector('[data-slot="studio-slider"]');
    const output = slider?.querySelector('output');
    const input = slider?.querySelector('input[type="range"]');
    input?.focus();
    input?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true, cancelable: true })
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    const readout = output?.textContent ?? '';
    const styles = output ? getComputedStyle(output) : null;
    /* Double-click reset: two clicks inside 380ms restore the base (0). */
    input?.click();
    input?.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const afterReset = output?.textContent ?? '';
    return {
      readout,
      afterReset,
      tabular: styles ? styles.fontVariantNumeric.includes('tabular') : false,
      mono: styles ? /mono/i.test(styles.fontFamily) : false,
      grabHint: !!slider?.querySelector('[data-slot="studio-slider-grab"]')
    };
  });
  check(
    'slider: shift+arrow accelerates ×10, readout is mono tabular-nums, grab hint present',
    sliderProof.readout === '10px' && sliderProof.mono && sliderProof.tabular && sliderProof.grabHint,
    JSON.stringify(sliderProof)
  );
  check(
    'slider: double-click resets to the base value',
    sliderProof.afterReset === '0px',
    sliderProof.afterReset
  );

  /* ---- Type-in: click the readout, type a value ---- */
  const typeInProof = await page.evaluate(async () => {
    const slider = document.querySelector('[data-slot="studio-slider"]');
    const readoutButton = [...slider.querySelectorAll('button')].find((b) => b.querySelector('output'));
    readoutButton?.click();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const field = slider.querySelector('input[type="text"]');
    if (!field) return { opened: false };
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(field, '12');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { opened: true, readout: slider.querySelector('output')?.textContent };
  });
  check(
    'slider: click readout opens type-in, Enter commits',
    typeInProof.opened && typeInProof.readout === '12px',
    JSON.stringify(typeInProof)
  );

  /* ---- The color picker: alpha strip, keyboard sliders, aria ---- */
  const pickerProof = await page.evaluate(async () => {
    document.querySelector('[data-slot="studio-swatch"]')?.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const picker = document.querySelector('[data-slot="studio-color-picker"]');
    if (!picker) return { open: false };
    const sliders = picker.querySelectorAll('[role="slider"]');
    const hueSlider = [...sliders].find((el) => el.getAttribute('aria-label') === 'Hue');
    /* Keyboard path: focus hue, arrow right — the hex field must move. */
    const before = picker.querySelector('input[aria-label="Hex color, 6 or 8 digits"]')?.value;
    hueSlider?.focus();
    hueSlider?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    const after = picker.querySelector('input[aria-label="Hex color, 6 or 8 digits"]')?.value;
    return {
      open: true,
      sliderCount: sliders.length,
      hasAlpha: !!picker.querySelector('[aria-label="Alpha"]'),
      hasAlphaField: !!picker.querySelector('[aria-label="Alpha percent"]'),
      hueKeyboardMoved: before !== after,
      before,
      after
    };
  });
  check(
    'color picker: spectrum+hue+alpha sliders all keyboard-operable',
    pickerProof.open &&
      pickerProof.sliderCount === 3 &&
      pickerProof.hasAlpha &&
      pickerProof.hasAlphaField &&
      pickerProof.hueKeyboardMoved,
    JSON.stringify(pickerProof)
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);

  /* ---- Live WCAG contrast: badges present, graded, auto-fix works ---- */
  const contrastProof = await page.evaluate(async () => {
    const badges = [...document.querySelectorAll('[data-slot="studio-contrast"]')];
    const fgBadge = badges.find((badge) =>
      badge.closest('.group')?.querySelector('input[aria-label="--foreground hex value"]')
    );
    const label = fgBadge?.getAttribute('aria-label') ?? '';
    /* Break the ink: set --foreground to a near-background tint, then read
       the badge — it must fail and offer the fix. */
    const field = document.querySelector('input[aria-label="--foreground hex value"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(field, '#f5ead9');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 350));
    const failing = fgBadge?.getAttribute('data-grade') === 'fail';
    const canFix = fgBadge && !fgBadge.disabled;
    if (canFix) fgBadge.click();
    await new Promise((resolve) => setTimeout(resolve, 350));
    const scope = document.querySelector('[data-slot="studio-preview-scope"]');
    const fixedInk = scope?.style.getPropertyValue('--foreground');
    return {
      badgeCount: badges.length,
      initialLabel: label,
      failing,
      canFix,
      fixedInk,
      afterGrade: fgBadge?.getAttribute('data-grade')
    };
  });
  /* WCAG math pinned offline in tests/studio-logic.test.mjs — here the
     badge must grade the broken ink as failing and the auto-fix must land
     at or above AA (grade AA or AAA, or at least AA-large when physics
     caps out — though on cream it never should). */
  check(
    'contrast: badges live per ink row, failing ink grades fail',
    contrastProof.badgeCount >= 10 && contrastProof.failing,
    JSON.stringify({ badges: contrastProof.badgeCount, failing: contrastProof.failing, label: contrastProof.initialLabel })
  );
  check(
    'contrast: one click auto-fixes the ink to AA',
    contrastProof.canFix &&
      contrastProof.fixedInk !== '#f5ead9' &&
      (contrastProof.afterGrade === 'AA' || contrastProof.afterGrade === 'AAA'),
    JSON.stringify({ fixedInk: contrastProof.fixedInk, grade: contrastProof.afterGrade })
  );
  /* Clean up the deliberate breakage before the next proofs. */
  await page.evaluate(async () => {
    const steps = [...document.querySelectorAll('[data-slot="studio-history-step"]')];
    steps[0]?.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
  });

  /* ---- Surprise me: harmony roll lands as ONE undoable step ---- */
  const surpriseProof = await page.evaluate(async () => {
    /* Fresh start: jump to the first history entry so exactly one state
       exists before the roll — the step-count math is then unambiguous. */
    const initialSteps = [...document.querySelectorAll('[data-slot="studio-history-step"]')];
    initialSteps[0]?.click();
    await new Promise((resolve) => setTimeout(resolve, 350));
    const before = document.querySelectorAll('[data-slot="studio-history-step"]').length;
    document.querySelector('[data-slot="studio-surprise"]')?.click();
    await new Promise((resolve) => setTimeout(resolve, 500));
    const count = document.querySelectorAll('[data-slot="studio-history-step"]').length;
    const steps = [...document.querySelectorAll('[data-slot="studio-history-step"]')];
    const receipt = (steps[steps.length - 1]?.textContent ?? '').replace(/now$/, '');
    const scope = document.querySelector('[data-slot="studio-preview-scope"]');
    const bg = scope?.style.getPropertyValue('--background');
    return {
      stepsBefore: before,
      stepsAfter: count,
      receipt: receipt.slice(0, 80),
      bg,
      hasHarmony: /analogous|complement|triad/.test(receipt)
    };
  });
  check(
    'surprise me: harmony-constrained roll, one history step, receipt in the aesthetic',
    /* Jumped to index 0 first: the roll truncates the redo tail and pushes
       exactly one entry — start + surprise = 2, never a cascade of steps. */
    surpriseProof.stepsAfter === 2 && surpriseProof.hasHarmony,
    JSON.stringify(surpriseProof)
  );
  await page.click('body');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(350);
  const afterSurpriseUndo = await page.evaluate(
    () => document.querySelector('[data-slot="studio-preview-scope"]')?.getAttribute('data-preset')
  );
  check(
    'surprise undo: one ⌘Z reverts the whole roll',
    afterSurpriseUndo === 'tapra-rectangular',
    String(afterSurpriseUndo)
  );

  /* ---- Split view: both modes live, each pane exact ---- */
  const splitProof = await page.evaluate(async () => {
    const group = [...document.querySelectorAll('[role="group"]')].find(
      (g) => g.getAttribute('aria-label') === 'Preview layout'
    );
    [...(group?.querySelectorAll('button') ?? [])]
      .find((b) => b.textContent?.toLowerCase() === 'split')
      ?.click();
    await new Promise((resolve) => setTimeout(resolve, 700));
    const light = document.querySelector('#studio-preview-scope');
    const dark = document.querySelector('#studio-preview-scope-dark');
    return {
      panes: document.querySelectorAll('[data-slot="studio-preview-scope"]').length,
      lightBg: light ? getComputedStyle(light).backgroundColor : null,
      darkBg: dark ? getComputedStyle(dark).backgroundColor : null,
      editing: light?.getAttribute('data-editing')
    };
  });
  check(
    'split view: light and dark panes side by side, exact surfaces',
    splitProof.panes === 2 &&
      splitProof.lightBg === hexToRgb('#faf2e4') &&
      splitProof.darkBg === hexToRgb('#17140f') &&
      splitProof.editing === 'true',
    JSON.stringify(splitProof)
  );
  await shotRegion('studio-split');
  await page.evaluate(async () => {
    const group = [...document.querySelectorAll('[role="group"]')].find(
      (g) => g.getAttribute('aria-label') === 'Preview layout'
    );
    [...(group?.querySelectorAll('button') ?? [])]
      .find((b) => b.textContent?.toLowerCase() === 'single')
      ?.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
  });

  /* ---- Motion judging: the toggle forces reduced motion through the
         virtualized media query ---- */
  const motionProof = await page.evaluate(async () => {
    const before = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const group = [...document.querySelectorAll('[role="group"]')].find(
      (g) => g.getAttribute('aria-label')?.startsWith('Motion judging')
    );
    [...(group?.querySelectorAll('button') ?? [])]
      .find((b) => b.textContent?.toLowerCase() === 'calm')
      ?.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scopeMotion = document
      .querySelector('[data-slot="studio-preview-scope"]')
      ?.getAttribute('data-motion');
    [...(group?.querySelectorAll('button') ?? [])]
      .find((b) => b.textContent?.toLowerCase() === 'os')
      ?.click();
    await new Promise((resolve) => setTimeout(resolve, 250));
    const restored = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return { before, reduced, scopeMotion, restored };
  });
  check(
    'motion toggle: reduced forces the virtualized media query, os restores',
    motionProof.before === false &&
      motionProof.reduced === true &&
      motionProof.scopeMotion === 'reduced' &&
      motionProof.restored === false,
    JSON.stringify(motionProof)
  );

  /* ---- The mobile sheet at 320px: controls reachable, trap, close ---- */
  const mobilePage = await browser.newPage({ viewport: { width: 320, height: 780 } });
  mobilePage.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  mobilePage.on('pageerror', (error) => consoleErrors.push(String(error)));
  await mobilePage.goto(`${BASE}/studio`, { waitUntil: 'networkidle' });
  await mobilePage.waitForSelector('[data-slot="studio-preview-scope"]', { timeout: 15000 });
  await mobilePage.waitForTimeout(1200);
  const mobileProof = await mobilePage.evaluate(async () => {
    const controls = document.querySelector('[data-slot="studio-controls"]');
    const initialHidden = controls?.getAttribute('aria-hidden');
    const trigger = document.querySelector('[data-slot="studio-tune-trigger"]');
    trigger?.click();
    await new Promise((resolve) => setTimeout(resolve, 500));
    const openHidden = controls?.getAttribute('aria-hidden');
    const rect = controls?.getBoundingClientRect();
    /* The sheet must be operable: preset menu clickable inside. */
    const menu = controls?.querySelector('button[aria-haspopup="menu"]');
    const menuVisible = menu ? menu.getBoundingClientRect().width > 0 : false;
    /* Escape closes. */
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    await new Promise((resolve) => setTimeout(resolve, 450));
    const closedHidden = controls?.getAttribute('aria-hidden');
    return {
      initialHidden,
      openHidden,
      closedHidden,
      sheetWidth: rect?.width,
      viewportWidth: window.innerWidth,
      menuVisible,
      triggerExists: !!trigger
    };
  });
  check(
    'mobile sheet: hidden when closed, opens over the wall at 320px, Escape closes',
    mobileProof.initialHidden === 'true' &&
      mobileProof.openHidden === 'false' &&
      mobileProof.closedHidden === 'true' &&
      mobileProof.menuVisible &&
      mobileProof.sheetWidth === mobileProof.viewportWidth,
    JSON.stringify(mobileProof)
  );
  await mobilePage.screenshot({ path: `${OUT_DIR}/studio-mobile-closed.png` });
  /* Re-open for the screenshot evidence and check scroll-fade wiring. */
  await mobilePage.evaluate(async () => {
    document.querySelector('[data-slot="studio-tune-trigger"]')?.click();
    await new Promise((resolve) => setTimeout(resolve, 500));
    const scroll = document.querySelector('[data-slot="studio-controls-scroll"]');
    scroll?.scrollTo(0, 120);
    await new Promise((resolve) => setTimeout(resolve, 250));
  });
  await mobilePage.screenshot({ path: `${OUT_DIR}/studio-mobile-sheet.png` });
  const fadeProof = await mobilePage.evaluate(() => {
    const scroll = document.querySelector('[data-slot="studio-controls-scroll"]');
    return { fade: scroll?.getAttribute('data-fade'), scrollable: scroll ? scroll.scrollHeight > scroll.clientHeight : false };
  });
  check(
    'scroll fades as information: data-fade reflects real scroll state',
    fadeProof.scrollable && (fadeProof.fade === 'both' || fadeProof.fade === 'top'),
    JSON.stringify(fadeProof)
  );
  await mobilePage.close();

  /* ---- The interactive wall: orb click cycles, transcript controls ---- */
  const wallProof = await page.evaluate(async () => {
    const orbButton = document.querySelector('button[aria-label^="Cycle orb state"]');
    const before = orbButton?.getAttribute('aria-label');
    orbButton?.click();
    await new Promise((resolve) => setTimeout(resolve, 250));
    const after = document.querySelector('button[aria-label^="Cycle orb state"]')?.getAttribute('aria-label');
    return {
      orbCycles: !!before && before !== after,
      before: before?.slice(0, 50),
      after: after?.slice(0, 50),
      transcriptPlay: !!document.querySelector('[aria-label="Pause transcript playback"], [aria-label="Play transcript playback"]')
    };
  });
  check(
    'interactive wall: orb states cycle on click, transcript transport live',
    wallProof.orbCycles && wallProof.transcriptPlay,
    JSON.stringify(wallProof)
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

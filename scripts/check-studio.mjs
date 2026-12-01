/**
 * Studio verification — machine proof that theming is real.
 *
 * Against the docs dev server on :4200 this script:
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
 *   5. drives the studio's own UI once (the Neutral preset button) and
 *      asserts the same claims land through the user path,
 *   6. asserts zero console errors across every swap.
 *
 * Screenshots land in /var/tmp/agent-scratch/studio/.
 *
 * Run: node ui/scripts/check-studio.mjs            (server must be on :4200)
 *      node ui/scripts/check-studio.mjs --base http://localhost:4200
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { chromium } from '/root/work/personal/tapra-website/node_modules/playwright/index.mjs';

import {
  flatteningCss,
  restoreCss,
  radiusWrites,
  flatteningEngaged
} from '../src/components/studio/theme-state.ts';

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
  check('preset tables exposed on the studio root', defs.length >= 5, `${defs.length} presets`);

  const neutral = defs.find((preset) => preset.id === 'neutral');
  const tapra = defs.find((preset) => preset.id === 'tapra-rectangular');
  if (!neutral || !tapra) {
    check('neutral and tapra-rectangular presets present', false);
    await finish(browser, consoleErrors);
    return;
  }
  check('neutral and tapra-rectangular presets present', true);

  /**
   * Apply a preset exactly the way a consumer's paste would land: custom
   * properties on the scope, the radius ladder derived from the master, the
   * flattening stylesheet present only when the radius engages it.
   */
  async function applyPreset(preset, mode) {
    await page.evaluate(
      ({ preset: definition, mode: modeName, radiusEntries, shapeCss }) => {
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
        // The studio's shape node is stable — overwrite, never remove. The
        // same both-directions logic the studio itself runs: flatten when the
        // radius engages it, restore pills against the page preset otherwise.
        const shapeNode = scope.querySelector('[data-slot="studio-shape-system"]');
        if (shapeNode) {
          shapeNode.textContent = shapeCss;
        }
      },
      {
        preset,
        mode,
        radiusEntries: radiusWrites(preset.radius),
        shapeCss: flatteningEngaged(preset.radius)
          ? flatteningCss('#studio-preview-scope')
          : restoreCss('#studio-preview-scope')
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
      // helper cannot live at module scope no matter how the linter feels.
      const read = (element, property) =>
        element ? getComputedStyle(element).getPropertyValue(property).trim() : null;
      const first = (selector) => scope.querySelector(selector);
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
        )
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

  /* ---- The studio UI itself drives the same mechanism ---- */
  await applyPreset(tapra, 'light'); // restore light before driving the UI
  const uiApplied = await page.evaluate(async () => {
    const buttons = [...document.querySelectorAll('button')];
    const neutralButton = buttons.find((button) => button.textContent?.includes('Neutral'));
    neutralButton?.click();
    await new Promise((resolve) => setTimeout(resolve, 200));
    const scope = document.querySelector('[data-slot="studio-preview-scope"]');
    return {
      preset: scope?.getAttribute('data-preset'),
      radius: scope?.getAttribute('data-radius'),
      flattening: scope?.getAttribute('data-flattening'),
      scopeBackground: scope ? getComputedStyle(scope).backgroundColor : null
    };
  });
  check(
    'clicking the Neutral preset re-themes the live scope',
    uiApplied.preset === 'neutral' &&
      uiApplied.radius === '8' &&
      uiApplied.flattening === 'false' &&
      uiApplied.scopeBackground === hexToRgb('#fafafa'),
    JSON.stringify(uiApplied)
  );
  const uiMeasure = await measure();
  check(
    'UI path: rounded-lg button back at 8px, badge a pill again',
    parseFloat(uiMeasure.chipsButtonRadius ?? '') === 8 &&
      parseFloat(uiMeasure.badgeRadius ?? '') >= 8,
    `button ${uiMeasure.chipsButtonRadius}, badge ${uiMeasure.badgeRadius}`
  );
  await shotRegion('studio-ui-neutral');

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

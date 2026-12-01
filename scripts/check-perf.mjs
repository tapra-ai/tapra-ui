/**
 * Worst-case-matrix performance gate — THE canonical measurement command.
 *
 * Assumes the production server is already running (`next start -p 4200` —
 * this script builds nothing and never restarts the server). Measures every
 * docs route under the worst-case matrix (ui/perf/matrix.mjs), diffs against
 * ui/perf/budgets.json, writes the machine-readable report to
 * ui/perf/last-report.json, prints the human table, and exits non-zero on
 * any budget violation.
 *
 * CANONICAL RUN — one command, on an idle machine, nothing else building:
 *
 *     node ui/scripts/check-perf.mjs --canonical
 *
 * CPU-throttled frame rates and long-task timings are only honest when the
 * host is idle and cells run strictly one at a time. --canonical asserts
 * that: sequential execution, report marked canonical. Without it the run
 * is validation-grade: --jobs may parallelize, the report is marked
 * non-canonical, and machine-dependent budget violations (timings, fps,
 * tbt) are printed as warnings instead of failures. Machine-independent
 * violations (JS bytes, console errors, horizontal overflow) fail the run
 * in every mode — they do not care how busy the machine is.
 *
 * Flags:
 *   --base <url>         server base URL (default http://localhost:4200)
 *   --canonical          sequential run, report marked canonical, all budgets enforced
 *   --jobs <n>           parallel cells (validation only, default 1)
 *   --routes a,b,c       restrict routes (paths without leading slash ok)
 *   --cells a,b          restrict cells (e.g. cheap-android,baseline+save-data)
 *   --budgets <path>     budgets file (default ui/perf/budgets.json)
 *   --report <path>      report output (default ui/perf/last-report.json)
 *   --no-budgets         measure and report without enforcing (never exits 1)
 *
 * Light validation example (non-canonical, says so in the report):
 *   node ui/scripts/check-perf.mjs --routes orb,waveform --cells cheap-android --jobs 2
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CATALOG } from '../src/lib/catalog.ts';
import { CANONICAL_CELLS, PROFILES, cellId, enumerateRoutes, runMatrix } from '../perf/matrix.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const UI_ROOT = resolve(HERE, '..');

function parseArgs(argv) {
  const args = {
    base: 'http://localhost:4200',
    canonical: false,
    jobs: 1,
    routes: null,
    cells: null,
    budgets: resolve(UI_ROOT, 'perf/budgets.json'),
    report: resolve(UI_ROOT, 'perf/last-report.json'),
    enforce: true
  };
  for (let index = 2; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--canonical') args.canonical = true;
    else if (flag === '--no-budgets') args.enforce = false;
    else if (flag === '--base') args.base = argv[++index];
    else if (flag === '--jobs') args.jobs = Number(argv[++index]);
    else if (flag === '--budgets') args.budgets = resolve(argv[++index]);
    else if (flag === '--report') args.report = resolve(argv[++index]);
    else if (flag === '--routes') {
      args.routes = argv[++index].split(',').map((route) => {
        const clean = route.trim().replace(/^\//, '');
        return clean ? `/${clean}` : '/';
      });
    } else if (flag === '--cells') {
      args.cells = argv[++index].split(',').map((raw) => {
        const id = raw.trim();
        const [profile, variant = 'none'] = id.split('+');
        return { profile, variant };
      });
    } else {
      throw new Error(`unknown flag: ${flag}`);
    }
  }
  if (args.canonical) args.jobs = 1;
  return args;
}

const WEAK_PROFILES = new Set(['cheap-android', 'old-laptop']);

/** The class a cell's machine-dependent budgets come from. */
function classOf(cellKey) {
  const profile = cellKey.split('+')[0];
  return WEAK_PROFILES.has(profile) ? 'weak' : 'baseline';
}

/**
 * Diff one measurement against the budgets. Returns violations (hard
 * failures in this mode) and warnings. Machine-independent violations are
 * hard in every mode; machine-dependent ones only in canonical mode.
 */
function diffMeasurement(measurement, budgets, canonical) {
  const violations = [];
  const warnings = [];
  const cellKey = measurement.cell;
  const route = measurement.route;
  const at = `${cellKey} ${route}`;

  if (!measurement.ok) {
    violations.push(`${at}: measurement failed — ${measurement.error}`);
    return { violations, warnings };
  }

  /* --- machine-independent: enforced everywhere, no exceptions --- */
  const jsKiB = measurement.jsBytes / 1024;
  const routeOverride = budgets.routeOverrides?.[route] ?? {};
  const jsBudget = routeOverride.jsKiB ?? budgets.universal.jsKiB;
  if (jsKiB > jsBudget) {
    violations.push(`${at}: first-load JS ${jsKiB.toFixed(0)} KiB over budget ${jsBudget} KiB`);
  }

  const errorCount = measurement.consoleErrors.length + measurement.pageErrors.length;
  if (errorCount > budgets.universal.consoleErrors) {
    const sample = [...measurement.consoleErrors, ...measurement.pageErrors][0] ?? '';
    violations.push(`${at}: ${errorCount} console/page errors — ${sample.slice(0, 120)}`);
  }
  if (measurement.failedRequests.length > 2) {
    warnings.push(
      `${at}: ${measurement.failedRequests.length} failed requests — ${measurement.failedRequests[0]}`
    );
  }

  if (measurement.overflow?.overflowing) {
    const offender = measurement.overflow.offenders[0];
    violations.push(
      `${at}: horizontal overflow +${measurement.overflow.excessPx}px` +
        (offender ? ` — widest: ${offender.path} (+${offender.rightOver}px)` : '')
    );
  }

  /* --- machine-dependent: hard in canonical mode, warnings otherwise --- */
  const report = canonical ? violations : warnings;
  const cls = budgets.classes[classOf(cellKey)] ?? budgets.classes.baseline;

  const isReducedMotion = cellKey.includes('reduced-motion');
  if (!isReducedMotion && measurement.animated && measurement.fps < cls.fpsMinWhenAnimating) {
    report.push(
      `${at}: animating at ${measurement.fps}fps below floor ${cls.fpsMinWhenAnimating}fps` +
        (canonical ? '' : ' (non-canonical run — machine noise possible)')
    );
  }
  if (measurement.tbtMs > cls.tbtMsMax) {
    report.push(
      `${at}: blocking time ${measurement.tbtMs}ms over budget ${cls.tbtMsMax}ms` +
        (canonical ? '' : ' (non-canonical run — machine noise possible)')
    );
  }
  if (measurement.timings.load > cls.loadMsMax) {
    report.push(`${at}: load ${measurement.timings.load}ms over budget ${cls.loadMsMax}ms`);
  }
  if (measurement.timings.domContentLoaded > cls.dclMsMax) {
    report.push(
      `${at}: domcontentloaded ${measurement.timings.domContentLoaded}ms over budget ${cls.dclMsMax}ms`
    );
  }

  return { violations, warnings };
}

function fmtKiB(bytes) {
  return bytes == null ? '—' : `${(bytes / 1024).toFixed(0)}`;
}
function fmtMs(ms) {
  return ms == null ? '—' : ms >= 10000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}`;
}

/** Human table: one row per route per cell. */
function printTable(results) {
  const header = [
    'cell'.padEnd(32),
    'route'.padEnd(20),
    'dcl'.padStart(7),
    'load'.padStart(7),
    'jsKiB'.padStart(6),
    '+post'.padStart(6),
    'err'.padStart(4),
    'ovf'.padStart(4),
    'fps'.padStart(6),
    'tbt'.padStart(7)
  ].join(' ');
  console.log(header);
  console.log('-'.repeat(header.length));
  let currentCell = null;
  for (const result of results) {
    if (result.cell !== currentCell) {
      currentCell = result.cell;
    }
    if (!result.ok) {
      console.log(
        `${result.cell.padEnd(32)} ${result.route.padEnd(20)} ${'MEASUREMENT FAILED'.padStart(7)}  ${result.error?.slice(0, 60) ?? ''}`
      );
      continue;
    }
    const errors = result.consoleErrors.length + result.pageErrors.length;
    const fps = result.animated ? result.fps.toFixed(0) : 'parked';
    console.log(
      [
        result.cell.padEnd(32),
        result.route.padEnd(20),
        fmtMs(result.timings.domContentLoaded).padStart(7),
        fmtMs(result.timings.load).padStart(7),
        fmtKiB(result.jsBytes).padStart(6),
        fmtKiB(result.jsPostLoadBytes ?? 0).padStart(6),
        String(errors).padStart(4),
        String(result.overflow?.excessPx ?? 0).padStart(4),
        String(fps).padStart(6),
        fmtMs(result.tbtMs).padStart(7)
      ].join(' ')
    );
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const budgets = JSON.parse(readFileSync(args.budgets, 'utf8'));

  const routes = args.routes ?? enumerateRoutes(CATALOG);
  const cells = args.cells ?? CANONICAL_CELLS;

  for (const cell of cells) {
    if (!PROFILES[cell.profile]) throw new Error(`unknown profile in cells: ${cell.profile}`);
  }

  console.log(
    `worst-case matrix: ${routes.length} routes × ${cells.length} cells = ${routes.length * cells.length} measurements`
  );
  console.log(
    `mode: ${args.canonical ? 'CANONICAL (sequential, all budgets enforced)' : `validation (non-canonical${args.jobs > 1 ? `, ${args.jobs} parallel` : ''})`}`
  );
  console.log(`server: ${args.base}\n`);

  const startedAt = Date.now();
  const results = await runMatrix({
    base: args.base,
    routes,
    cells,
    parallel: args.canonical ? 1 : args.jobs,
    onProgress: (result, done, total) => {
      const mark = result.ok ? '·' : 'x';
      process.stdout.write(
        `\r${mark} ${done}/${total} ${result.cell} ${result.route} (${(result.durationMs / 1000).toFixed(0)}s)   `
      );
      if (done < total) process.stdout.write('\r');
      else process.stdout.write('\n\n');
    }
  });

  /* Enforce. */
  const violations = [];
  const warnings = [];
  if (args.enforce) {
    for (const result of results) {
      const diff = diffMeasurement(result, budgets, args.canonical);
      violations.push(...diff.violations);
      warnings.push(...diff.warnings);
    }
  }

  /* Report. */
  mkdirSync(dirname(args.report), { recursive: true });
  const report = {
    generatedAt: new Date().toISOString(),
    canonical: args.canonical,
    base: args.base,
    durationMs: Date.now() - startedAt,
    budgetsFile: args.budgets,
    cells: cells.map(cellId),
    routes,
    results,
    violations,
    warnings
  };
  writeFileSync(args.report, JSON.stringify(report, null, 2));

  printTable(results);

  console.log(
    `\nreport: ${args.report}${args.canonical ? '' : ' — NON-CANONICAL (machine-dependent numbers are indicative only)'}`
  );
  if (warnings.length) {
    console.log(`\nwarnings (${warnings.length}):`);
    for (const warning of warnings) console.log(`  ! ${warning}`);
  }
  if (violations.length) {
    console.error(`\nbudget violations (${violations.length}):`);
    for (const violation of violations) console.error(`  x ${violation}`);
    process.exit(1);
  }
  console.log(
    `\nall budgets green (${results.length} measurements, ${((Date.now() - startedAt) / 1000).toFixed(0)}s)`
  );
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

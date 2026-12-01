/**
 * The matrix audit — machine verification of src/lib/personas.ts.
 *
 * The persona matrix is only worth having if it cannot rot. This script fails
 * the suite when:
 *
 * - a job cell is blank (no coverage, no gap, no rejection — the matrix is
 *   exhaustive or it is worthless)
 * - a job cell is ambiguous (more than one verdict present)
 * - coverage names a component that is not in the registry, or one that has
 *   no docs page to read (hidden items are not a user-facing answer)
 * - a demoSlug does not resolve to a real docs route
 * - a gap spec is incomplete (name/job/acceptance/priority all non-empty —
 *   for OPEN gaps; rejected cells carry rationale instead of acceptance)
 * - two gaps share a name but not a definition (one backlog, one spec)
 * - ids are duplicated or a persona falls outside the 3–5 job range
 *
 * Run: node scripts/check-personas.mjs
 * Wired into the suite by tests/personas.test.mjs.
 */
import { fileURLToPath } from 'node:url';

import { PERSONAS } from '../src/lib/personas.ts';
import { CATALOG } from '../src/lib/catalog.ts';
import { REGISTRY_ITEMS } from '../registry-items.mjs';

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PRIORITIES = new Set(['P0', 'P1', 'P2']);

const at = (persona, job) => `${persona?.id ?? '(unknown persona)'}${job ? `/${job.id}` : ''}`;

/** Same name must mean same spec — shared gaps are literally shared objects. */
function compareGapSpec(a, b) {
  return a.job === b.job && a.acceptance === b.acceptance && a.priority === b.priority;
}

/**
 * The docs routes a demoSlug may resolve to: every catalog page plus the two
 * standalone routes. Routes resolve because the app router serves them, and
 * static segments win over [slug] for /personas.
 */
function documentedRoutes() {
  const routes = new Set(CATALOG.map((entry) => entry.slug));
  routes.add('personas');
  return routes;
}

/** Registry items that have a docs page: present in the catalog and not hidden. */
function documentableItems() {
  const catalogSlugs = new Set(CATALOG.map((entry) => entry.slug));
  const names = new Set();
  for (const [slug, item] of Object.entries(REGISTRY_ITEMS)) {
    if (!item.hidden && catalogSlugs.has(slug)) names.add(slug);
  }
  return names;
}

/**
 * Verify the matrix. Returns a list of human-readable failures; empty means
 * the matrix is sound. Pure function of the data — the CLI prints it, the
 * test suite asserts it is empty.
 */
export function checkPersonas(personas = PERSONAS) {
  const failures = [];
  const routes = documentedRoutes();
  const items = documentableItems();
  const allRegistryNames = new Set(Object.keys(REGISTRY_ITEMS));

  /* Persona-level shape. */
  if (!Array.isArray(personas) || personas.length === 0) {
    failures.push('matrix: no personas defined');
    return failures;
  }

  const personaIds = new Set();
  for (const persona of personas) {
    const where = at(persona, null);
    if (!persona.id || !KEBAB.test(persona.id)) {
      failures.push(`${where}: persona id missing or not kebab-case`);
    } else if (personaIds.has(persona.id)) {
      failures.push(`${where}: duplicate persona id`);
    }
    personaIds.add(persona.id);

    for (const field of ['name', 'epithet', 'context']) {
      if (typeof persona[field] !== 'string' || !persona[field].trim()) {
        failures.push(`${where}: empty ${field}`);
      }
    }

    if (!Array.isArray(persona.jobs) || persona.jobs.length < 3 || persona.jobs.length > 5) {
      failures.push(`${where}: persona has ${persona.jobs?.length ?? 0} jobs — spec is 3 to 5`);
    }
  }

  /* Gap dedup integrity: same name must mean same spec. */
  const gapSpecsByName = new Map();

  /* Job-level shape. */
  for (const persona of personas) {
    const jobIds = new Set();
    for (const job of persona.jobs ?? []) {
      const where = at(persona, job);

      if (!job.id || !KEBAB.test(job.id)) {
        failures.push(`${where}: job id missing or not kebab-case`);
      } else if (jobIds.has(job.id)) {
        failures.push(`${where}: duplicate job id within persona`);
      }
      jobIds.add(job.id);

      if (typeof job.job !== 'string' || !job.job.trim()) {
        failures.push(`${where}: blank cell — job description is empty`);
      }

      const verdicts = [job.coverage ? 1 : 0, job.gap ? 1 : 0, job.rejected ? 1 : 0];
      const present = verdicts.reduce((a, b) => a + b, 0);
      if (present === 0) {
        failures.push(`${where}: blank cell — no coverage, no gap, no rejection`);
        continue;
      }
      if (present > 1) {
        failures.push(`${where}: ambiguous cell — exactly one verdict allowed`);
        continue;
      }

      /* Coverage cells: real, documented registry items only. */
      if (job.coverage) {
        const components = job.coverage.components;
        if (!Array.isArray(components) || components.length === 0) {
          failures.push(`${where}: coverage lists zero components`);
        } else {
          for (const name of components) {
            if (!allRegistryNames.has(name)) {
              failures.push(`${where}: coverage names '${name}' — not a registry item`);
            } else if (!items.has(name)) {
              failures.push(
                `${where}: coverage names '${name}' — hidden or undocumented, not a user-facing answer`
              );
            }
          }
          if (new Set(components).size !== components.length) {
            failures.push(`${where}: coverage lists a component twice`);
          }
        }
        if (job.coverage.demoSlug !== undefined && !routes.has(job.coverage.demoSlug)) {
          failures.push(`${where}: demoSlug '${job.coverage.demoSlug}' resolves to no docs route`);
        }
        if (job.coverage.note !== undefined && !job.coverage.note.trim()) {
          failures.push(`${where}: coverage note is present but empty — write it or drop it`);
        }
      }

      /* Open gap cells: the full backlog spec. */
      if (job.gap) {
        const gap = job.gap;
        if (!gap.name || !KEBAB.test(gap.name)) {
          failures.push(`${where}: gap name missing or not kebab-case`);
        }
        for (const field of ['job', 'acceptance']) {
          if (typeof gap[field] !== 'string' || !gap[field].trim()) {
            failures.push(`${where}: gap '${gap.name ?? '?'}' has empty ${field}`);
          }
        }
        if (!PRIORITIES.has(gap.priority)) {
          failures.push(`${where}: gap '${gap.name ?? '?'}' priority must be P0, P1 or P2`);
        }
        if (gap.name) {
          const seen = gapSpecsByName.get(gap.name);
          if (seen && !compareGapSpec(seen, gap)) {
            failures.push(
              `${where}: gap '${gap.name}' redefined — one backlog, one spec (share the object)`
            );
          } else {
            gapSpecsByName.set(gap.name, gap);
          }
        }
      }

      /* Rejected cells: rationale mandatory, acceptance meaningless. */
      if (job.rejected) {
        const gap = job.rejected;
        if (!gap.name || !KEBAB.test(gap.name)) {
          failures.push(`${where}: rejected name missing or not kebab-case`);
        }
        if (typeof gap.job !== 'string' || !gap.job.trim()) {
          failures.push(`${where}: rejected '${gap.name ?? '?'}' has empty job`);
        }
        if (typeof gap.rationale !== 'string' || !gap.rationale.trim()) {
          failures.push(
            `${where}: rejected '${gap.name ?? '?'}' has no rationale — a rejection you cannot defend is a gap`
          );
        }
      }
    }
  }

  return failures;
}

/* CLI entry: print every failure and exit non-zero. */
const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  const failures = checkPersonas();
  if (failures.length) {
    console.error(`Persona matrix audit failed (${failures.length}):`);
    for (const failure of failures) console.error(`  x ${failure}`);
    process.exit(1);
  }
  const jobs = PERSONAS.reduce((count, persona) => count + persona.jobs.length, 0);
  console.log(
    `Persona matrix sound: ${PERSONAS.length} personas, ${jobs} jobs, zero blank or dangling cells`
  );
}

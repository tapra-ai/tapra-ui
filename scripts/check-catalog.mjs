#!/usr/bin/env node
/**
 * Catalog ↔ manifest drift gate.
 *
 * The catalog's per-entry `registryDependencies` is user-facing copy: the
 * "Installs with" chips on every docs page. The manifest's is install truth.
 * When they disagree the docs lie — this script fails the build before that
 * ships.
 *
 * Ground truth discipline (learned the hard way): the manifest is IMPORTED
 * as the module it is — never regex-parsed. The catalog is parsed with
 * strictly entry-bounded windows: a regex lazy-match across the whole file
 * silently crosses entry boundaries and reports phantom agreement.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { REGISTRY_ITEMS } from '../registry-items.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Install truth: item -> plain dependency names. */
function manifestDeps() {
  const deps = {};
  for (const [name, item] of Object.entries(REGISTRY_ITEMS)) {
    deps[name] = (item.registryDependencies ?? []).map((d) =>
      d.startsWith('@tapra-ui/') ? d.slice('@tapra-ui/'.length) : d
    );
  }
  return deps;
}

/**
 * Catalog copy: entries split on their exact opening lines, each window cut
 * at its own closing brace — a dep list can never bleed across entries.
 */
function catalogDeps() {
  const src = readFileSync(join(root, 'src/lib/catalog.ts'), 'utf8');
  const deps = {};
  const entries = src.split(/\n {2}\{\n {4}slug: '/).slice(1);
  for (const entry of entries) {
    const slug = entry.slice(0, entry.indexOf("'"));
    const body = entry.slice(0, entry.indexOf('\n  }'));
    const match = body.match(/registryDependencies: \[([\s\S]*?)\]/);
    deps[slug] = match ? [...match[1].matchAll(/'([a-z-]+)'/g)].map((x) => x[1]) : [];
  }
  return deps;
}

const manifest = manifestDeps();
const catalog = catalogDeps();
let drift = 0;

for (const [slug, catDeps] of Object.entries(catalog)) {
  const trueDeps = manifest[slug];
  if (!trueDeps) continue; // catalog-only entries are audited elsewhere
  const missing = trueDeps.filter((d) => !catDeps.includes(d));
  const extra = catDeps.filter((d) => !trueDeps.includes(d));
  if (missing.length || extra.length) {
    drift += 1;
    console.error(`drift ${slug}: missing [${missing.join(', ')}] extra [${extra.join(', ')}]`);
  }
}

if (drift > 0) {
  console.error(`catalog drift: ${drift} entries disagree with registry-items.mjs`);
  process.exit(1);
}
console.log(`catalog honest: ${Object.keys(catalog).length} entries match the manifest`);

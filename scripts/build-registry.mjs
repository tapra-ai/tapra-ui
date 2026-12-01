/**
 * Build the static shadcn registry: inline every item's sources into
 * public/r/<slug>.json per the registry-item schema.
 *
 * This script is also the packaging honesty gate. It fails the build when:
 * - a manifest file does not exist on disk
 * - shipped source imports a package it does not declare
 * - shipped source imports @tabler/icons-react (registry components speak
 *   lucide, which the CLI rewrites to the consumer's icon library)
 * - shipped source references Tapra-brand tokens (--brand, --link, --ink)
 *   that consumers will never have
 *
 * Run: node scripts/build-registry.mjs [base-url]
 * The optional base URL overrides the default production origin baked into
 * cross-item dependency URLs.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { REGISTRY_ITEMS, resolveRegistryDependencies } from '../registry-items.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE_URL = (process.argv[2] ?? 'https://ui.tapra.tn').replace(/\/$/, '');
const SCHEMA_URL = 'https://ui.shadcn.com/schema/registry-item.json';

const FORBIDDEN_PATTERNS = [
  { pattern: /@tabler\/icons-react/, reason: 'registry components use lucide-react only' },
  { pattern: /['"]@\/registry\//, reason: 'stale pre-restructure import path' },
  { pattern: /var\(--brand/, reason: 'Tapra-brand token: consumers do not have it' },
  { pattern: /var\(--ink/, reason: 'Tapra-brand token: consumers do not have it' },
  { pattern: /var\(--link/, reason: 'Tapra-brand token: consumers do not have it' }
];

/** Rough import audit: every package import must be declared (react is implicit). */
const IMPLICIT_PACKAGES = new Set(['react', 'react-dom', 'react/jsx-runtime']);

function packageImports(source) {
  const found = new Set();
  const matcher = /from\s+['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(matcher)) {
    const specifier = match[1];
    if (specifier.startsWith('@/') || specifier.startsWith('.')) continue;
    // Strip subpaths: 'lucide-react/dist/x' → 'lucide-react'; scoped stays scoped.
    const pkg = specifier.startsWith('@')
      ? specifier.split('/').slice(0, 2).join('/')
      : specifier.split('/')[0];
    if (!IMPLICIT_PACKAGES.has(pkg)) found.add(pkg);
  }
  return [...found];
}

const failures = [];
const index = [];

for (const [slug, item] of Object.entries(REGISTRY_ITEMS)) {
  const files = [];
  for (const file of item.files ?? []) {
    const absolute = join(root, file.path);
    if (!existsSync(absolute)) {
      failures.push(`${slug}: missing source file ${file.path}`);
      continue;
    }
    const content = readFileSync(absolute, 'utf8');

    for (const { pattern, reason } of FORBIDDEN_PATTERNS) {
      if (pattern.test(content)) {
        failures.push(`${slug}: ${file.path} — forbidden: ${reason}`);
      }
    }

    for (const pkg of packageImports(content)) {
      if (!item.dependencies.includes(pkg)) {
        failures.push(`${slug}: ${file.path} imports '${pkg}' but does not declare it`);
      }
    }

    files.push({
      path: file.path,
      target: file.target,
      type: file.type,
      content
    });
  }

  // cssVars/css payloads are global-write surfaces: they get the same
  // forbidden-token scan as shipped source, because a brand token in a
  // theme item would be written into the consumer's stylesheet verbatim.
  for (const payload of [item.cssVars, item.css].filter(Boolean)) {
    const serialized = JSON.stringify(payload);
    for (const { pattern, reason } of FORBIDDEN_PATTERNS) {
      if (pattern.test(serialized)) {
        failures.push(`${slug}: cssVars/css — forbidden: ${reason}`);
      }
    }
  }

  if (!files.length && !item.cssVars && !item.css) {
    failures.push(`${slug}: item ships nothing — no files, no cssVars, no css`);
    continue;
  }

  const json = {
    $schema: SCHEMA_URL,
    name: slug,
    type: item.type,
    title:
      item.title ??
      slug
        .split('-')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' '),
    ...(item.description ? { description: item.description } : {}),
    ...(item.docs ? { docs: item.docs } : {}),
    dependencies: item.dependencies,
    registryDependencies: resolveRegistryDependencies(slug, BASE_URL),
    ...(item.cssVars ? { cssVars: item.cssVars } : {}),
    ...(item.css ? { css: item.css } : {}),
    files
  };

  index.push({
    name: slug,
    type: item.type,
    hidden: Boolean(item.hidden),
    dependencies: item.dependencies,
    registryDependencies: json.registryDependencies
  });

  const outDir = join(root, 'public', 'r');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${slug}.json`), `${JSON.stringify(json, null, 2)}\n`);
}

writeFileSync(
  join(root, 'public', 'r', 'registry.json'),
  `${JSON.stringify(
    {
      $schema: 'https://ui.shadcn.com/schema/registry.json',
      name: 'tapra-ui',
      homepage: BASE_URL,
      items: index
    },
    null,
    2
  )}\n`
);

if (failures.length) {
  console.error('Registry build failed:');
  for (const failure of failures) console.error(`  x ${failure}`);
  process.exit(1);
}

console.log(`Registry built: ${index.length} items -> public/r/ (base ${BASE_URL})`);

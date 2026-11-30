/**
 * Read the baked registry JSONs for the docs source view. The docs literally
 * display the artifact users install — no parallel source of truth.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export interface RegistryFileView {
  path: string;
  target: string;
  content: string;
}

export function registryFilesFor(slug: string): RegistryFileView[] {
  const file = join(process.cwd(), 'public', 'r', `${slug}.json`);
  if (!existsSync(file)) return [];
  try {
    const json = JSON.parse(readFileSync(file, 'utf8')) as {
      files?: Array<{ path: string; target: string; content: string }>;
    };
    return json.files ?? [];
  } catch {
    return [];
  }
}

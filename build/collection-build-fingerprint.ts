import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const COLLECTION_BUILD_FINGERPRINT_FILES = [
  'src/candidate/analyze.ts',
  'src/collection/models.ts',
  'src/collection/semrush-response.ts',
  'src/collection/semrush-filter.ts',
  'src/collection/url-ranking.ts',
  'src/collection/probe-plan.ts',
  'src/collection/runner.ts',
  'src/local/repositories.ts',
  'src/local/excel-export.ts',
] as const;

export function computeCollectionBuildFingerprint(
  projectRoot: string,
): string {
  const hash = createHash('sha256');
  for (const relativePath of COLLECTION_BUILD_FINGERPRINT_FILES) {
    hash.update(relativePath, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(readFileSync(resolve(projectRoot, relativePath)));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex').slice(0, 12);
}

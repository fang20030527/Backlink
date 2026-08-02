import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  COLLECTION_BUILD_FINGERPRINT_FILES,
  computeCollectionBuildFingerprint,
} from '../../build/collection-build-fingerprint';

const cleanup: string[] = [];

afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((directory) => (
    rm(directory, { recursive: true, force: true })
  )));
});

async function fixtureRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'collection-fingerprint-'));
  cleanup.push(root);
  for (const relativePath of COLLECTION_BUILD_FINGERPRINT_FILES) {
    const absolutePath = join(root, relativePath);
    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, `${relativePath}\n`, 'utf8');
  }
  return root;
}

describe('collection build fingerprint', () => {
  it('tracks candidate eligibility logic used by collection probing', () => {
    expect(COLLECTION_BUILD_FINGERPRINT_FILES)
      .toContain('src/candidate/analyze.ts');
  });

  it('is deterministic and changes with the collection data path', async () => {
    const root = await fixtureRoot();
    const first = computeCollectionBuildFingerprint(root);
    const second = computeCollectionBuildFingerprint(root);

    expect(first).toMatch(/^[a-f\d]{12}$/);
    expect(second).toBe(first);

    await writeFile(
      join(root, 'src/collection/url-ranking.ts'),
      'ranking changed\n',
      'utf8',
    );
    expect(computeCollectionBuildFingerprint(root)).not.toBe(first);
  });
});

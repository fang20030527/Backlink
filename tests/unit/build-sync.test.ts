import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const cleanup: string[] = [];
const script = resolve(
  process.cwd(),
  'scripts/verify-extension-build.mjs',
);

afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((directory) => (
    rm(directory, { recursive: true, force: true })
  )));
});

async function directories(): Promise<{ built: string; loaded: string }> {
  const root = await mkdtemp(join(tmpdir(), 'extension-build-sync-'));
  cleanup.push(root);
  const built = join(root, 'built');
  const loaded = join(root, 'loaded');
  await Promise.all([
    mkdir(join(built, 'chunks'), { recursive: true }),
    mkdir(join(loaded, 'chunks'), { recursive: true }),
  ]);
  for (const directory of [built, loaded]) {
    await writeFile(
      join(directory, 'manifest.json'),
      JSON.stringify({
        version: '0.1.0',
        version_name: 'collection-test',
      }),
    );
    await writeFile(
      join(directory, 'chunks', 'background.js'),
      'same bytes\n',
    );
  }
  return { built, loaded };
}

describe('extension build synchronization verifier', () => {
  it('accepts identical trees and rejects a stale loaded tree', async () => {
    const { built, loaded } = await directories();
    const matching = execFileSync(
      process.execPath,
      [script, built, loaded],
      { encoding: 'utf8' },
    );
    expect(matching).toContain('BUILD_SYNC_MATCH');
    expect(matching).toContain('version_name=collection-test');

    await writeFile(
      join(loaded, 'chunks', 'background.js'),
      'stale bytes\n',
    );
    const stale = spawnSync(
      process.execPath,
      [script, built, loaded],
      { encoding: 'utf8' },
    );
    expect(stale.status).toBe(1);
    expect(stale.stderr).toContain(
      'BUILD_SYNC_MISMATCH content_mismatch:chunks/background.js',
    );
  });
});

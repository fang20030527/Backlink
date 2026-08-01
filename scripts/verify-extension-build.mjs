#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { resolve, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

function normalizedRelative(root, absolutePath) {
  return relative(root, absolutePath).split(sep).join('/');
}

async function listFiles(root, directory = root) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolutePath = resolve(directory, entry.name);
    const stats = await lstat(absolutePath);
    if (stats.isSymbolicLink()) {
      throw new Error(
        `symlink_not_supported:${normalizedRelative(root, absolutePath)}`,
      );
    }
    if (stats.isDirectory()) {
      files.push(...await listFiles(root, absolutePath));
    } else if (stats.isFile()) {
      files.push(absolutePath);
    }
  }
  return files;
}

export async function snapshotTree(directory) {
  const root = resolve(directory);
  const absoluteFiles = (await listFiles(root)).sort((left, right) => (
    normalizedRelative(root, left).localeCompare(
      normalizedRelative(root, right),
    )
  ));
  const aggregate = createHash('sha256');
  const entries = [];
  let bytes = 0;
  for (const absolutePath of absoluteFiles) {
    const relativePath = normalizedRelative(root, absolutePath);
    const content = await readFile(absolutePath);
    const sha256 = createHash('sha256').update(content).digest('hex');
    entries.push({ relativePath, bytes: content.byteLength, sha256 });
    bytes += content.byteLength;
    aggregate.update(relativePath, 'utf8');
    aggregate.update('\0', 'utf8');
    aggregate.update(content);
    aggregate.update('\0', 'utf8');
  }
  return {
    root,
    files: entries.length,
    bytes,
    sha256: aggregate.digest('hex'),
    entries,
  };
}

function firstDifference(left, right) {
  const leftByPath = new Map(left.entries.map((entry) => [
    entry.relativePath,
    entry,
  ]));
  const rightByPath = new Map(right.entries.map((entry) => [
    entry.relativePath,
    entry,
  ]));
  const paths = [...new Set([
    ...leftByPath.keys(),
    ...rightByPath.keys(),
  ])].sort();
  for (const path of paths) {
    const leftEntry = leftByPath.get(path);
    const rightEntry = rightByPath.get(path);
    if (!leftEntry) return `only_in_loaded:${path}`;
    if (!rightEntry) return `only_in_built:${path}`;
    if (leftEntry.sha256 !== rightEntry.sha256) {
      return `content_mismatch:${path}`;
    }
  }
  return 'aggregate_mismatch';
}

async function manifestVersionName(root) {
  try {
    const manifest = JSON.parse(await readFile(
      resolve(root, 'manifest.json'),
      'utf8',
    ));
    return manifest.version_name ?? manifest.version ?? '';
  } catch {
    return '';
  }
}

async function main() {
  const [builtDirectory, loadedDirectory] = process.argv.slice(2);
  if (!builtDirectory || !loadedDirectory) {
    console.error(
      'Usage: node scripts/verify-extension-build.mjs <built-dir> '
      + '<loaded-dir>',
    );
    process.exitCode = 2;
    return;
  }

  const built = await snapshotTree(builtDirectory);
  const loaded = await snapshotTree(loadedDirectory);
  const builtVersion = await manifestVersionName(built.root);
  const loadedVersion = await manifestVersionName(loaded.root);
  console.log(
    `built files=${built.files} bytes=${built.bytes} sha256=${built.sha256}`,
  );
  console.log(
    `loaded files=${loaded.files} bytes=${loaded.bytes} `
    + `sha256=${loaded.sha256}`,
  );
  console.log(`built version_name=${builtVersion || '(missing)'}`);
  console.log(`loaded version_name=${loadedVersion || '(missing)'}`);

  if (built.sha256 !== loaded.sha256) {
    console.error(`BUILD_SYNC_MISMATCH ${firstDifference(built, loaded)}`);
    process.exitCode = 1;
    return;
  }
  console.log('BUILD_SYNC_MATCH');
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

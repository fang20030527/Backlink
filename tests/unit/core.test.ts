import { afterEach, describe, expect, it, vi } from 'vitest';
import { stableId } from '../../src/core/ids';
import { normalizeDomain, normalizeUrl } from '../../src/core/normalize';
import { assertTransition } from '../../src/workflow/transitions';

const STABLE_ID_VECTOR = 'cf05bade60e5bade369e5a2f92633deb'
  + '61dc9c953dbfffa60911dea47885916a';

describe('URL normalization', () => {
  it('removes fragments and tracking parameters while keeping stable query order', () => {
    expect(
      normalizeUrl('HTTPS://Example.com:443/post/?z=2&utm_source=x&a=1#comments'),
    ).toBe('https://example.com/post/?a=1&z=2');
  });

  it('normalizes a domain to its lowercase ASCII hostname', () => {
    expect(normalizeDomain('https://WWW.Example.com/a')).toBe('www.example.com');
  });
});

describe('stable IDs', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the same lowercase SHA-256 value for the same parts', async () => {
    const first = await stableId(['project-1', 'https://example.com/']);
    const second = await stableId(['project-1', 'https://example.com/']);

    expect(first).toBe(second);
    expect(first).toBe(STABLE_ID_VECTOR);
  });

  it('separates parts so ambiguous concatenations cannot collide', async () => {
    expect(await stableId(['ab', 'c'])).not.toBe(await stableId(['a', 'bc']));
  });

  it('keeps the same SHA-256 value when Web Crypto subtle is unavailable', async () => {
    vi.stubGlobal('crypto', {
      getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto),
    });

    await expect(stableId(['project-1', 'https://example.com/']))
      .resolves.toBe(STABLE_ID_VECTOR);
  });
});

describe('queue transitions', () => {
  it('allows the reviewed path from processing through filled to published', () => {
    expect(() => assertTransition('processing', 'filled')).not.toThrow();
    expect(() => assertTransition('filled', 'published')).not.toThrow();
  });

  it('rejects a direct pending to published transition', () => {
    expect(() => assertTransition('pending', 'published')).toThrow(
      'Invalid queue transition: pending -> published',
    );
  });

  it('keeps terminal states terminal', () => {
    expect(() => assertTransition('published', 'processing')).toThrow();
    expect(() => assertTransition('skipped', 'pending')).toThrow();
    expect(() => assertTransition('failed', 'pending')).toThrow();
  });
});

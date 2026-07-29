import { describe, expect, it } from 'vitest';
import { stableId } from '../../src/core/ids';
import { normalizeDomain, normalizeUrl } from '../../src/core/normalize';
import { assertTransition } from '../../src/workflow/transitions';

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
  it('returns the same lowercase SHA-256 value for the same parts', async () => {
    const first = await stableId(['project-1', 'https://example.com/']);
    const second = await stableId(['project-1', 'https://example.com/']);

    expect(first).toBe(second);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
  });

  it('separates parts so ambiguous concatenations cannot collide', async () => {
    expect(await stableId(['ab', 'c'])).not.toBe(await stableId(['a', 'bc']));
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

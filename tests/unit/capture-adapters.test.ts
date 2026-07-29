import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ahrefsAdapter } from '../../src/capture/adapters/ahrefs';
import { semrushAdapter } from '../../src/capture/adapters/semrush';

function fixture(name: string): unknown {
  const path = resolve(process.cwd(), 'tests', 'fixtures', name);
  return JSON.parse(readFileSync(path, 'utf8'));
}

describe('Ahrefs capture adapter', () => {
  it('matches registered backlink endpoints and parses only valid source URLs', () => {
    expect(ahrefsAdapter.matches({
      url: 'https://app.ahrefs.com/v4/stGetFreeBacklinksList?target=example.com',
      method: 'POST',
    })).toBe(true);

    expect(ahrefsAdapter.parse(fixture('ahrefs-backlinks.json'))).toEqual([{
      url: 'https://blog.example.com/article/',
      sourceDomain: 'blog.example.com',
      sourceType: 'ahrefs',
    }]);
  });

  it('rejects unrelated payloads instead of scraping arbitrary JSON', () => {
    expect(() => ahrefsAdapter.parse({ user: { email: 'private@example.com' } }))
      .toThrow('Unsupported Ahrefs response');
  });
});

describe('Semrush capture adapter', () => {
  it('matches registered endpoints and normalizes source URLs', () => {
    expect(semrushAdapter.matches({
      url: 'https://www.semrush.com/analytics/backlinks/rows?target=example.com',
      method: 'GET',
    })).toBe(true);

    expect(semrushAdapter.parse(fixture('semrush-backlinks.json'))).toEqual([{
      url: 'https://notes.example.net/post/',
      sourceDomain: 'notes.example.net',
      sourceType: 'semrush',
    }]);
  });
});

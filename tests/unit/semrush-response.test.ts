import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  matchesSemrushBacklinkEndpoint,
  parseSemrushResponse,
  SemrushSchemaError,
} from '../../src/collection/semrush-response';

const fixture = JSON.parse(readFileSync(resolve(
  process.cwd(),
  'tests/fixtures/semrush-webapi2.json',
), 'utf8')) as unknown;

describe('Semrush webapi2 response', () => {
  it('matches only the Semrush backlink endpoint', () => {
    expect(matchesSemrushBacklinkEndpoint(
      'https://mirror.example/analytics/backlinks/webapi2/?action=report&type=backlinks&target=x',
    )).toBe(true);
    expect(matchesSemrushBacklinkEndpoint(
      'https://mirror.example/analytics/backlinks/webapi2/?action=report&type=backlinks_categories_profile_v2&target=x',
    )).toBe(false);
    expect(matchesSemrushBacklinkEndpoint(
      'https://mirror.example/account/webapi2?type=backlinks',
    )).toBe(false);
  });

  it('maps known aliases and redacts unrelated fields', () => {
    const [row] = parseSemrushResponse(fixture);
    expect(row).toMatchObject({
      sourceUrl: 'https://blog.example.com/2026/guide/',
      sourceDomain: 'blog.example.com',
      linkType: 'text',
      activityStatus: 'active',
      newLostStatus: 'new',
      authorityScore: 18,
      followType: 'nofollow',
      sourceIndex: 0,
    });
    expect(JSON.stringify(row?.rawMetrics)).toContain('anchor');
    expect(JSON.stringify(row?.rawMetrics)).not.toContain('account_email');
  });

  it('recognizes supported aliases and keeps malformed nonempty URLs', () => {
    const rows = parseSemrushResponse({
      backlinks: [{
        urlFrom: 'not-a-url',
        domainFrom: 'SOURCE.EXAMPLE',
        type: 'TEXT',
        active: true,
        record_status: 'ACTIVE',
        ascore: '12',
        is_nofollow: false,
      }],
    });

    expect(rows[0]).toMatchObject({
      sourceUrl: 'not-a-url',
      sourceDomain: 'source.example',
      linkType: 'text',
      activityStatus: 'active',
      newLostStatus: 'active',
      authorityScore: 12,
      followType: 'follow',
    });
  });

  it('maps the current webapi2 backlinks container and boolean flags', () => {
    const rows = parseSemrushResponse({
      status: 'ok',
      threshold: 0,
      backlinks: {
        target: 'openfront.io',
        total: 1,
        limit: 20,
        offset: 0,
        data: [{
          source_url: 'https://blog.example.com/articles/guide/',
          text: true,
          newlink: true,
          lostlink: false,
          domain_ascore: 37,
          nofollow: false,
        }],
      },
    });

    expect(rows[0]).toMatchObject({
      sourceUrl: 'https://blog.example.com/articles/guide/',
      sourceDomain: 'blog.example.com',
      linkType: 'text',
      activityStatus: 'active',
      newLostStatus: 'new',
      authorityScore: 37,
      followType: 'follow',
    });
  });

  it('rejects an unknown batch shape instead of recursively guessing', () => {
    expect(() => parseSemrushResponse({ nested: { unknown: [] } }))
      .toThrow(SemrushSchemaError);
  });

  it('rejects a batch whose required fields cannot be mapped', () => {
    expect(() => parseSemrushResponse({ data: { rows: [{ status: 'active' }] } }))
      .toThrow(/source URL/i);
  });
});

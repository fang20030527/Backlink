import { describe, expect, it } from 'vitest';
import type { CapturedSemrushRow } from '../../src/collection/models';
import { filterSemrushRow } from '../../src/collection/semrush-filter';

function row(
  patch: Partial<CapturedSemrushRow> = {},
): CapturedSemrushRow {
  return {
    sourceUrl: 'https://blog.example/2026/guide/',
    sourceDomain: 'blog.example',
    linkType: 'text',
    activityStatus: 'active',
    newLostStatus: 'new',
    authorityScore: 10,
    followType: 'nofollow',
    rawMetrics: {},
    sourceIndex: 0,
    ...patch,
  };
}

describe('Semrush first-layer filtering', () => {
  it.each([
    [{ linkType: 'image' }, 'non_text'],
    [{ activityStatus: 'inactive' }, 'inactive'],
    [{ newLostStatus: 'lost' }, 'lost'],
  ] as const)('rejects %j as %s', (patch, reason) => {
    expect(filterSemrushRow(row(patch), [])).toMatchObject({
      keep: false,
      reason,
    });
  });

  it.each([
    'best-casino.example',
    'adult-portal.example',
    'seo-buy-backlink.example',
    'safe12345.example',
    'www1.example.com',
    'anything.tk',
  ])('rejects spam-like domain %s', (domain) => {
    expect(filterSemrushRow(row({ sourceDomain: domain }), [])).toMatchObject({
      keep: false,
      reason: 'spam_domain',
    });
  });

  it('supports project-specific spam tokens', () => {
    expect(filterSemrushRow(
      row({ sourceDomain: 'linkfarm.example' }),
      ['linkfarm'],
    )).toEqual({
      keep: false,
      reason: 'spam_domain',
      ruleId: 'project_token:linkfarm',
    });
  });

  it('retains AS and follow metadata without filtering it', () => {
    expect(filterSemrushRow(row({
      authorityScore: 0,
      followType: 'nofollow',
    }), [])).toEqual({
      keep: true,
      reason: '',
      ruleId: '',
    });
  });

  it('retains a malformed nonempty URL as an explicit filter failure', () => {
    expect(filterSemrushRow(row({ sourceUrl: 'not-a-url' }), [])).toEqual({
      keep: false,
      reason: 'invalid_url',
      ruleId: 'invalid_url',
    });
  });
});

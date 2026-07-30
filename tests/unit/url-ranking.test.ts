import { describe, expect, it } from 'vitest';
import type { CapturedSemrushRow } from '../../src/collection/models';
import {
  scoreArticleUrl,
  selectDomainWinners,
} from '../../src/collection/url-ranking';

function row(
  patch: Partial<CapturedSemrushRow> = {},
): CapturedSemrushRow {
  return {
    sourceUrl: 'https://same.example/blog/2026/07/guide/',
    sourceDomain: 'same.example',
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

describe('article URL ranking', () => {
  it('scores positive path signals', () => {
    expect(scoreArticleUrl(
      'https://same.example/blog/2026/07/guide/',
    )).toEqual({
      keep: true,
      score: 9,
      reason: '',
      ruleId: '',
    });
  });

  it.each([
    ['https://example.com/', 'non_article_url'],
    ['https://example.com/category/news/', 'non_article_url'],
    ['https://example.com/blog/file.pdf', 'unsupported_resource'],
  ] as const)('rejects %s', (url, reason) => {
    expect(scoreArticleUrl(url)).toMatchObject({ keep: false, reason });
  });

  it('keeps the highest-scoring article URL per source domain', () => {
    const result = selectDomainWinners([
      row({
        sourceUrl: 'https://same.example/updates/company-news',
        sourceIndex: 0,
      }),
      row({
        sourceUrl: 'https://same.example/blog/2026/07/guide/',
        sourceIndex: 1,
      }),
    ]);
    expect(result.get('same.example')?.winner.sourceUrl)
      .toBe('https://same.example/blog/2026/07/guide/');
    expect(result.get('same.example')?.losers).toHaveLength(1);
  });

  it('breaks score ties by active, then new, then source order', () => {
    const result = selectDomainWinners([
      row({
        sourceUrl: 'https://same.example/blog/older/',
        activityStatus: 'new',
        newLostStatus: '',
        sourceIndex: 0,
      }),
      row({
        sourceUrl: 'https://same.example/blog/active/',
        activityStatus: 'active',
        newLostStatus: '',
        sourceIndex: 2,
      }),
      row({
        sourceUrl: 'https://same.example/blog/active-first/',
        activityStatus: 'active',
        newLostStatus: '',
        sourceIndex: 1,
      }),
    ]);
    expect(result.get('same.example')?.winner.sourceUrl)
      .toBe('https://same.example/blog/active-first/');
  });
});

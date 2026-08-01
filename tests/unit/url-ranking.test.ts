import { describe, expect, it } from 'vitest';
import type { CapturedSemrushRow } from '../../src/collection/models';
import {
  rankDomainCandidates,
  scoreArticleUrl,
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
      score: 7,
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

  it('rejects known resources without rejecting dotted article slugs', () => {
    expect(scoreArticleUrl(
      'https://same.example/blog/my-product.v3',
    )).toMatchObject({ keep: true });
    expect(scoreArticleUrl(
      'https://same.example/blog/hero.jpg',
    )).toMatchObject({
      keep: false,
      reason: 'unsupported_resource',
    });
  });

  it('keeps a short single-segment HTML candidate at low priority', () => {
    expect(scoreArticleUrl(
      'https://same.example/about',
    )).toMatchObject({
      keep: true,
      score: 0,
      reason: '',
    });
  });

  it('scores human-readable final slugs, including Unicode words', () => {
    expect(scoreArticleUrl(
      'https://same.example/how-to-export-saas',
    )).toMatchObject({ keep: true, score: 2 });
    expect(scoreArticleUrl(
      'https://same.example/%E5%A6%82%E4%BD%95-%E5%81%9A%E5%A5%BD-seo-%E5%A4%96%E9%93%BE/',
    )).toMatchObject({ keep: true, score: 2 });
  });

  it.each([
    'https://selfup-skool.com/openfront-how-to-play/',
    'https://www.archyde.com/fitzpatrick-eyes-schefflers-burden-at-2025-open-championship/',
    'https://mychromebook.fr/comment-jouer-et-gagner-a-openfront-io/',
    'https://www.likegames.de/openfront-ein-strategie-browsergame-aehnlich-dem-spiel-risiko/',
  ])('scores a confirmed Semrush article URL: %s', (url) => {
    expect(scoreArticleUrl(url)).toEqual({
      keep: true,
      score: 2,
      reason: '',
      ruleId: '',
    });
  });

  it('does not award article-slug score to hash-like page routes', () => {
    for (const url of [
      'https://directory.example/page-bbdc01eff3290bbe0beec70473abaab3.html',
      'https://directory.example/page-deadbeef-1234-abcd.html',
    ]) {
      expect(scoreArticleUrl(url)).toMatchObject({ keep: true, score: 0 });
    }
  });

  it('prioritizes a human-readable article slug over generic nested routes', () => {
    const article = scoreArticleUrl(
      'https://selfup-skool.com/openfront-how-to-play/',
    );
    for (const genericRoute of [
      'https://knows.sbs/domain/domain/part/94747/',
      'https://analytics.example/stats/128501/',
      'https://board.example/b.php/favorites_action.php?id=123',
      'https://directory.example/page-bbdc01eff3290bbe0beec70473abaab3.html',
    ]) {
      expect(article.score).toBeGreaterThan(
        scoreArticleUrl(genericRoute).score,
      );
    }
  });

  it.each([
    'https://example.com/moontide/category/play/page/11/',
    'https://example.com/tag/seo/',
    'https://example.com/author/alex/',
    'https://example.com/search/openfront/',
    'https://example.com/?s=openfront',
    'https://co.search.yahoo.com/mobile/s?p=openfront',
  ])('rejects an explicit listing or search URL: %s', (url) => {
    expect(scoreArticleUrl(url)).toMatchObject({
      keep: false,
      reason: 'non_article_url',
    });
  });

  it('returns every candidate per exact hostname in stable rank order', () => {
    const result = rankDomainCandidates([
      row({
        sourceUrl: 'https://same.example/updates/company-news',
        sourceIndex: 0,
      }),
      row({
        sourceUrl: 'https://same.example/blog/2026/07/guide/',
        sourceIndex: 1,
      }),
      row({
        sourceUrl: 'https://same.example/blog/active-first/',
        sourceIndex: 2,
      }),
    ]);
    expect(result.get('same.example')?.map(({ row: candidate }) => (
      candidate.sourceUrl
    ))).toEqual([
      'https://same.example/blog/2026/07/guide/',
      'https://same.example/blog/active-first/',
      'https://same.example/updates/company-news',
    ]);
  });

  it('groups by the URL hostname instead of a broader reported domain', () => {
    const result = rankDomainCandidates([
      row({
        sourceUrl: 'https://www.same.example/blog/a/',
        sourceDomain: 'same.example',
        sourceIndex: 0,
      }),
      row({
        sourceUrl: 'https://community.same.example/blog/b/',
        sourceDomain: 'same.example',
        sourceIndex: 1,
      }),
    ]);

    expect([...result.keys()]).toEqual([
      'www.same.example',
      'community.same.example',
    ]);
  });

  it('breaks score ties by active, then new, then source order', () => {
    const result = rankDomainCandidates([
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
    expect(result.get('same.example')?.[0]?.row.sourceUrl)
      .toBe('https://same.example/blog/active-first/');
  });
});

import type { CapturedSemrushRow } from './models';
import type { SemrushFilterReason } from './semrush-filter';

const POSITIVE_SEGMENTS = new Set(['blog', 'post', 'article', 'news']);
const REJECTED_FIRST_SEGMENTS = new Set([
  'tag',
  'category',
  'author',
  'page',
]);
const ALLOWED_EXTENSIONS = new Set(['', '.html', '.htm', '.php']);
const CALENDAR_PATH = /\/\d{4}\/(?:0?[1-9]|1[0-2])(?:\/(?:0?[1-9]|[12]\d|3[01]))?(?:\/|$)/;

export interface UrlDecision {
  keep: boolean;
  score: number;
  reason: Extract<
    SemrushFilterReason,
    'invalid_url' | 'unsupported_resource' | 'non_article_url'
  > | '';
  ruleId: string;
}

export interface RankedLoser {
  row: CapturedSemrushRow;
  score: number;
  winner: CapturedSemrushRow;
}

export interface RankedWinner {
  winner: CapturedSemrushRow;
  winnerScore: number;
  losers: RankedLoser[];
}

function extension(pathname: string): string {
  const finalSegment = pathname.split('/').filter(Boolean).at(-1) ?? '';
  const match = /\.[a-z\d]+$/i.exec(finalSegment);
  return match?.[0].toLowerCase() ?? '';
}

export function scoreArticleUrl(rawUrl: string): UrlDecision {
  let url: URL;
  try {
    url = new URL(rawUrl);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
  } catch {
    return {
      keep: false,
      score: 0,
      reason: 'invalid_url',
      ruleId: 'invalid_url',
    };
  }

  const segments = url.pathname.split('/').filter(Boolean)
    .map((segment) => segment.toLowerCase());
  if (segments.length === 0) {
    return {
      keep: false,
      score: 0,
      reason: 'non_article_url',
      ruleId: 'homepage',
    };
  }
  const firstSegment = segments[0] ?? '';
  if (REJECTED_FIRST_SEGMENTS.has(firstSegment)) {
    return {
      keep: false,
      score: 0,
      reason: 'non_article_url',
      ruleId: `listing:${firstSegment}`,
    };
  }

  const fileExtension = extension(url.pathname);
  if (!ALLOWED_EXTENSIONS.has(fileExtension)) {
    return {
      keep: false,
      score: 0,
      reason: 'unsupported_resource',
      ruleId: `extension:${fileExtension}`,
    };
  }

  let score = 0;
  if (segments.some((segment) => POSITIVE_SEGMENTS.has(segment))) score += 4;
  if (CALENDAR_PATH.test(url.pathname)) score += 3;
  if (segments.length >= 2) score += 2;
  if (score === 0) {
    return {
      keep: false,
      score: 0,
      reason: 'non_article_url',
      ruleId: 'no_article_signal',
    };
  }
  return { keep: true, score, reason: '', ruleId: '' };
}

function activityPriority(row: CapturedSemrushRow): number {
  return row.activityStatus.toLowerCase() === 'active' ? 1 : 0;
}

function newPriority(row: CapturedSemrushRow): number {
  return row.newLostStatus.toLowerCase() === 'new' ? 1 : 0;
}

function normalizedDomain(row: CapturedSemrushRow): string {
  if (row.sourceDomain.trim()) return row.sourceDomain.trim().toLowerCase();
  try {
    return new URL(row.sourceUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function selectDomainWinners(
  rows: readonly CapturedSemrushRow[],
): Map<string, RankedWinner> {
  const grouped = new Map<
    string,
    Array<{ row: CapturedSemrushRow; score: number }>
  >();
  for (const row of rows) {
    const decision = scoreArticleUrl(row.sourceUrl);
    const domain = normalizedDomain(row);
    if (!decision.keep || !domain) continue;
    const current = grouped.get(domain) ?? [];
    current.push({ row, score: decision.score });
    grouped.set(domain, current);
  }

  const result = new Map<string, RankedWinner>();
  for (const [domain, candidates] of grouped) {
    candidates.sort((left, right) => (
      right.score - left.score
      || activityPriority(right.row) - activityPriority(left.row)
      || newPriority(right.row) - newPriority(left.row)
      || left.row.sourceIndex - right.row.sourceIndex
      || left.row.sourceUrl.localeCompare(right.row.sourceUrl)
    ));
    const selected = candidates[0];
    if (!selected) continue;
    result.set(domain, {
      winner: selected.row,
      winnerScore: selected.score,
      losers: candidates.slice(1).map((candidate) => ({
        row: candidate.row,
        score: candidate.score,
        winner: selected.row,
      })),
    });
  }
  return result;
}

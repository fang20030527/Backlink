import type { CapturedSemrushRow } from './models';
import type { SemrushFilterReason } from './semrush-filter';

const POSITIVE_SEGMENTS = new Set(['blog', 'post', 'article', 'news']);
const ARTICLE_PAGE_EXTENSIONS = new Set(['.htm', '.html', '.php']);
const LISTING_SEGMENTS = new Set([
  'archive',
  'author',
  'category',
  'feed',
  'search',
  'tag',
]);
const SEARCH_QUERY_KEYS = new Set(['q', 's', 'search']);
const HUMAN_READABLE_SLUG_SCORE = 2;
const OPAQUE_PAGE_SLUG = /^page[-_](?:[a-f\d]{4,}[-_]*)+$/i;
const REJECTED_RESOURCE_EXTENSIONS = new Set([
  '.7z',
  '.avi',
  '.css',
  '.csv',
  '.doc',
  '.docx',
  '.eot',
  '.gif',
  '.gz',
  '.ico',
  '.jpeg',
  '.jpg',
  '.js',
  '.json',
  '.map',
  '.mjs',
  '.mov',
  '.mp3',
  '.mp4',
  '.pdf',
  '.png',
  '.ppt',
  '.pptx',
  '.rar',
  '.rss',
  '.svg',
  '.tar',
  '.ttf',
  '.webm',
  '.webp',
  '.woff',
  '.woff2',
  '.xls',
  '.xlsx',
  '.xml',
  '.zip',
]);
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

export interface RankedCandidate<T extends CapturedSemrushRow> {
  row: T;
  score: number;
}

function extension(pathname: string): string {
  const finalSegment = pathname.split('/').filter(Boolean).at(-1) ?? '';
  const match = /\.[a-z\d]+$/i.exec(finalSegment);
  return match?.[0].toLowerCase() ?? '';
}

function isExplicitListingOrSearch(url: URL, segments: string[]): boolean {
  if (url.hostname.toLowerCase().split('.').includes('search')) return true;
  if (segments.some((segment) => LISTING_SEGMENTS.has(segment))) return true;
  if (segments.some((segment, index) => (
    segment === 'page' && /^\d+$/.test(segments[index + 1] ?? '')
  ))) {
    return true;
  }
  return [...url.searchParams.keys()].some(
    (key) => SEARCH_QUERY_KEYS.has(key.toLowerCase()),
  );
}

function humanReadableArticleSlug(pathname: string): boolean {
  const encodedSlug = pathname.split('/').filter(Boolean).at(-1) ?? '';
  let slug = encodedSlug;
  try {
    slug = decodeURIComponent(encodedSlug);
  } catch {
    // Keep the encoded value; malformed percent escapes are not a reason to
    // reject an otherwise valid candidate URL.
  }
  const fileExtension = extension(slug);
  const withoutExtension = ARTICLE_PAGE_EXTENSIONS.has(fileExtension)
    ? slug.slice(0, -fileExtension.length)
    : slug;
  if (OPAQUE_PAGE_SLUG.test(withoutExtension)) return false;
  const meaningfulWords = withoutExtension
    .split(/[-_]+/u)
    .filter((word) => (word.match(/\p{L}/gu)?.length ?? 0) >= 2);
  return meaningfulWords.length >= 3;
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
  if (isExplicitListingOrSearch(url, segments)) {
    return {
      keep: false,
      score: 0,
      reason: 'non_article_url',
      ruleId: 'listing_or_search',
    };
  }

  const fileExtension = extension(url.pathname);
  if (REJECTED_RESOURCE_EXTENSIONS.has(fileExtension)) {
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
  if (humanReadableArticleSlug(url.pathname)) {
    score += HUMAN_READABLE_SLUG_SCORE;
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
  try {
    return new URL(row.sourceUrl).hostname.toLowerCase().replace(/\.+$/, '');
  } catch {
    return row.sourceDomain.trim().toLowerCase().replace(/\.+$/, '');
  }
}

export function rankDomainCandidates<T extends CapturedSemrushRow>(
  rows: readonly T[],
): Map<string, RankedCandidate<T>[]> {
  const grouped = new Map<string, RankedCandidate<T>[]>();
  for (const row of rows) {
    const decision = scoreArticleUrl(row.sourceUrl);
    const domain = normalizedDomain(row);
    if (!decision.keep || !domain) continue;
    const candidates = grouped.get(domain) ?? [];
    candidates.push({ row, score: decision.score });
    grouped.set(domain, candidates);
  }

  for (const candidates of grouped.values()) {
    candidates.sort((left, right) => (
      right.score - left.score
      || activityPriority(right.row) - activityPriority(left.row)
      || newPriority(right.row) - newPriority(left.row)
      || left.row.sourceIndex - right.row.sourceIndex
      || left.row.sourceUrl.localeCompare(right.row.sourceUrl)
    ));
  }
  return grouped;
}

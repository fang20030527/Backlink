import { normalizeDomain } from '../core/normalize';
import type { SkipReason } from '../core/models';
import type {
  CandidateAnalysis,
  CandidateProbePolicy,
  CommentFormMap,
} from './contracts';
import { genericCommentAdapter } from './forms/generic';
import { wordpressCommentAdapter } from './forms/wordpress';

const EMPTY_CONTEXT = {
  title: '',
  text: '',
  language: 'und',
  existingComments: [],
  discoveredDomains: [],
  latestCommentAt: '',
  linkPlacement: '',
  form: null,
} satisfies Omit<CandidateAnalysis, 'publishable' | 'skipReason'>;

function skipped(skipReason: SkipReason): CandidateAnalysis {
  return { publishable: false, skipReason, ...EMPTY_CONTEXT };
}

function cleanText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function hasCaptcha(document: Document): boolean {
  return Boolean(document.querySelector(
    'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], '
    + '[data-sitekey], .g-recaptcha, .h-captcha',
  ));
}

function hasConsentGate(document: Document): boolean {
  return Boolean(document.querySelector(
    '#cookie-consent, #onetrust-banner-sdk, '
    + '[aria-modal="true"][class*="consent" i], [role="dialog"][id*="consent" i]',
  ));
}

function findCommentForm(document: Document): HTMLFormElement | null {
  return [...document.querySelectorAll<HTMLFormElement>('form')]
    .find((form) => form.querySelector(
      'textarea[name="comment"], textarea[id*="comment" i]',
    )) ?? null;
}

function mapCommentForm(
  document: Document,
  form: HTMLFormElement,
): CommentFormMap | null {
  return (
    wordpressCommentAdapter.map(document, form)
    ?? genericCommentAdapter.map(document, form)
  );
}

function hasWebsiteField(form: HTMLFormElement): boolean {
  return Boolean(form.querySelector(
    'input[type="url"], input[autocomplete="url"], '
    + 'input[name="url"], input[name="website"], input#url',
  ));
}

function commentDateValue(element: Element): string {
  return (
    element.getAttribute('datetime')
    ?? element.getAttribute('content')
    ?? cleanText(element.textContent)
  );
}

function extractLatestCommentAt(document: Document): string {
  const dates: number[] = [];
  const containers = document.querySelectorAll(
    '.comment, [itemprop="comment"], li[id^="comment-"], '
    + '.comment-list > li, #comments li',
  );
  for (const container of containers) {
    for (const element of container.querySelectorAll(
      'time[datetime], [itemprop="dateCreated"], '
      + '.comment-date, .comment-metadata time',
    )) {
      const parsed = Date.parse(commentDateValue(element));
      if (!Number.isNaN(parsed)) dates.push(parsed);
    }
  }
  if (dates.length === 0) return '';
  return new Date(Math.max(...dates)).toISOString();
}

function recentCommentDecision(
  comments: string[],
  latestCommentAt: string,
  policy: CandidateProbePolicy,
): SkipReason | '' {
  if (!policy.requireRecentComment) return '';
  if (comments.length === 0) return 'no_comments';
  if (!latestCommentAt) return 'comment_activity_unknown';
  const now = new Date(policy.now);
  const latest = new Date(latestCommentAt);
  if (Number.isNaN(now.getTime()) || Number.isNaN(latest.getTime())) {
    return 'comment_activity_unknown';
  }
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(
    cutoff.getUTCFullYear() - Math.max(0, policy.maxCommentAgeYears),
  );
  return latest.getTime() < cutoff.getTime() ? 'comments_inactive' : '';
}

function extractComments(document: Document): string[] {
  return [...document.querySelectorAll(
    '.comment-content, [itemprop="commentText"]',
  )]
    .map((element) => cleanText(element.textContent))
    .filter(Boolean)
    .slice(0, 20);
}

function extractDiscoveredDomains(document: Document): string[] {
  const domains = new Set<string>();
  for (const anchor of document.querySelectorAll<HTMLAnchorElement>(
    '.comment-author a[href], .comment-meta a[rel~="external"]',
  )) {
    try {
      const url = new URL(anchor.href, document.baseURI);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      domains.add(normalizeDomain(url.toString()));
    } catch {
      continue;
    }
    if (domains.size >= 100) break;
  }
  return [...domains];
}

export function defaultCandidateProbePolicy(): CandidateProbePolicy {
  return {
    allowBodyLinkFallback: false,
    requireRecentComment: true,
    maxCommentAgeYears: 2,
    now: new Date().toISOString(),
  };
}

export function analyzeCandidate(
  document: Document,
  policy = defaultCandidateProbePolicy(),
): CandidateAnalysis {
  if (
    document.querySelector('form[action*="login" i], #loginform, input[type="password"]')
  ) {
    return skipped('login_required');
  }
  if (hasCaptcha(document)) return skipped('captcha');
  if (hasConsentGate(document)) return skipped('consent_required');
  if (
    document.querySelector('.comments-closed, [data-comments-closed="true"]')
    || /comments? (?:are|is) closed/i.test(document.body?.textContent ?? '')
  ) {
    return skipped('comments_closed');
  }

  const form = findCommentForm(document);
  if (!form) return skipped('no_comment_form');
  const websiteField = hasWebsiteField(form);
  if (!websiteField && !policy.allowBodyLinkFallback) {
    return skipped('no_website_field');
  }

  const formMap = mapCommentForm(document, form);
  if (!formMap) return skipped('unsupported_form');
  const existingComments = extractComments(document);
  const latestCommentAt = extractLatestCommentAt(document);
  const activitySkip = recentCommentDecision(
    existingComments,
    latestCommentAt,
    policy,
  );
  if (activitySkip) return skipped(activitySkip);

  const article = document.querySelector('article, main');
  const title = cleanText(
    article?.querySelector('h1')?.textContent
    ?? document.querySelector('h1')?.textContent
    ?? document.title,
  );

  return {
    publishable: true,
    skipReason: '',
    title,
    text: cleanText(article?.textContent).slice(0, 8_000),
    language: document.documentElement.lang || 'und',
    existingComments,
    discoveredDomains: extractDiscoveredDomains(document),
    latestCommentAt,
    linkPlacement: websiteField
      ? 'website_field'
      : 'body_link_fallback',
    form: formMap,
  };
}

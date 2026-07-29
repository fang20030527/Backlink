import { normalizeDomain } from '../core/normalize';
import type { SkipReason } from '../core/models';
import type { CandidateAnalysis, CommentFormMap } from './contracts';
import { genericCommentAdapter } from './forms/generic';
import { wordpressCommentAdapter } from './forms/wordpress';

const EMPTY_CONTEXT = {
  title: '',
  text: '',
  language: 'und',
  existingComments: [],
  discoveredDomains: [],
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
    + 'input[name="url"], input[name="website"]',
  ));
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

export function analyzeCandidate(document: Document): CandidateAnalysis {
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
  if (!hasWebsiteField(form)) return skipped('no_website_field');

  const formMap = mapCommentForm(document, form);
  if (!formMap) return skipped('unsupported_form');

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
    existingComments: extractComments(document),
    discoveredDomains: extractDiscoveredDomains(document),
    form: formMap,
  };
}

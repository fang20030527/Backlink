import { randomToken } from '../core/ids';
import type { SkipReason } from '../core/models';
import { normalizeDomain } from '../core/normalize';
import { fieldIsVisible } from './atomic-fill';
import {
  articleFingerprint,
  formFingerprint,
  normalizedDocumentUrl,
} from './context-identity';
import type {
  CandidateAnalysis,
  CandidateProbePolicy,
  CandidateWarning,
  FillFormMap,
} from './contracts';
import { genericCommentAdapter } from './forms/generic';
import { wordpressCommentAdapter } from './forms/wordpress';

const ELEMENT_INSTANCE_TOKENS = new WeakMap<Element, string>();

function elementInstanceToken(element: Element): string {
  const existing = ELEMENT_INSTANCE_TOKENS.get(element);
  if (existing) return existing;
  const created = randomToken();
  ELEMENT_INSTANCE_TOKENS.set(element, created);
  return created;
}

function cleanText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function emptyIdentity(document: Document, token: string) {
  const finalUrl = normalizedDocumentUrl(document.location?.href ?? document.baseURI);
  return {
    finalUrl,
    origin: new URL(finalUrl).origin,
    pageInstanceToken: token,
    articleFingerprint: '',
    formFingerprint: '',
  };
}

async function skipped(
  document: Document,
  token: string,
  skipReason: SkipReason,
  details: {
    warnings?: CandidateWarning[];
    formCount?: number;
  } = {},
): Promise<CandidateAnalysis> {
  return {
    publishable: false,
    skipReason,
    title: '',
    text: '',
    language: 'und',
    languageConfidence: 0,
    existingComments: [],
    discoveredDomains: [],
    latestCommentAt: '',
    warnings: details.warnings ?? [],
    formCount: details.formCount ?? 0,
    linkPlacement: '',
    form: null,
    pageIdentity: emptyIdentity(document, token),
  };
}

function hasCaptcha(document: Document): boolean {
  return Boolean(document.querySelector(
    'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], '
    + 'iframe[src*="challenges.cloudflare.com"], [data-sitekey], '
    + '.g-recaptcha, .h-captcha, .cf-turnstile, [class*="turnstile" i]',
  ));
}

function hasConsentGate(document: Document): boolean {
  return Boolean(document.querySelector(
    '#cookie-consent, #onetrust-banner-sdk, '
    + '[aria-modal="true"][class*="consent" i], '
    + '[role="dialog"][id*="consent" i]',
  ));
}

function findCommentForms(document: Document): HTMLFormElement[] {
  return [...document.querySelectorAll<HTMLFormElement>('form')]
    .filter((form) => form.querySelector(
      'textarea[name="comment"], textarea[id*="comment" i]',
    ));
}

function mapCommentForm(
  document: Document,
  form: HTMLFormElement,
): FillFormMap | null {
  return wordpressCommentAdapter.map(document, form)
    ?? genericCommentAdapter.map(document, form);
}


type EditableField = HTMLInputElement | HTMLTextAreaElement;

function mappedFormTargetIsSafe(
  document: Document,
  form: HTMLFormElement,
  map: FillFormMap,
): boolean {
  try {
    const pageUrl = new URL(document.location?.href ?? document.baseURI);
    const actionUrl = new URL(map.actionUrl ?? form.action, pageUrl);
    if (actionUrl.protocol !== 'http:' && actionUrl.protocol !== 'https:') {
      return false;
    }
    // Production candidate documents are HTTP(S). Unit DOMParser documents
    // can have an opaque URL; in that case the protocol check remains useful,
    // while exact same-origin enforcement occurs for every real tab document.
    return (pageUrl.protocol !== 'http:' && pageUrl.protocol !== 'https:')
      || actionUrl.origin === pageUrl.origin;
  } catch {
    return false;
  }
}

function mappedFormIsEditable(
  document: Document,
  form: HTMLFormElement,
  map: FillFormMap,
): boolean {
  const selectors = [
    map.selectors.author,
    map.selectors.email,
    ...(map.selectors.website ? [map.selectors.website] : []),
    map.selectors.comment,
  ];
  if (!mappedFormTargetIsSafe(document, form, map)) return false;
  const view = document.defaultView;
  if (!view) return false;
  const fields: EditableField[] = [];
  for (const selector of selectors) {
    const matches = document.querySelectorAll(selector);
    if (matches.length !== 1) return false;
    const field = matches[0];
    if (!(field instanceof view.HTMLInputElement)
      && !(field instanceof view.HTMLTextAreaElement)) return false;
    if (
      field.form !== form
      || !field.isConnected
      || field.disabled
      || field.readOnly
      || !fieldIsVisible(field)
    ) return false;
    fields.push(field);
  }
  return new Set(fields).size === fields.length;
}

function mappedFormInstanceIdentity(
  document: Document,
  form: HTMLFormElement,
  map: FillFormMap,
): string {
  const selectors = [
    map.selectors.author,
    map.selectors.email,
    ...(map.selectors.website ? [map.selectors.website] : []),
    map.selectors.comment,
  ];
  // `mappedFormIsEditable` has already proved each selector resolves exactly
  // once. Include each concrete node token so replacing a field with an
  // identical clone changes the persisted form fingerprint.
  return [
    elementInstanceToken(form),
    ...selectors.map((selector) => (
      elementInstanceToken(document.querySelector(selector)!)
    )),
  ].join('\u001f');
}

function articleContext(
  document: Document,
): { title: string; text: string } {
  const root = document.querySelector('article, main') ?? document.body;
  const title = cleanText(
    root?.querySelector('h1')?.textContent
    ?? document.querySelector('h1')?.textContent
    ?? document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content
    ?? document.title,
  );
  if (!root) return { title, text: '' };
  const clone = root.cloneNode(true) as Element;
  clone.querySelectorAll(
    'script, style, noscript, template, form, nav, aside, footer, '
    + '#comments, .comments, .comment-list, .comment-respond, '
    + '.comment, [itemprop="comment"]',
  ).forEach((element) => element.remove());
  const description = cleanText(
    document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content
    ?? document.querySelector<HTMLMetaElement>('meta[property="og:description"]')?.content,
  );
  const text = cleanText(clone.textContent) || description;
  return { title, text: text.slice(0, 4_000) };
}

function hasBlockingLoginRequirement(
  document: Document,
  form: HTMLFormElement | null,
): boolean {
  if (form) return false;
  const text = cleanText(document.body?.textContent).toLowerCase();
  return Boolean(document.querySelector(
    '[data-comment-login-required="true"], .must-log-in, '
    + '.comment-login-required',
  )) || /(?:log in|sign in) to (?:leave|post) a comment/.test(text);
}

function commentDateValue(element: Element): string {
  return element.getAttribute('datetime')
    ?? element.getAttribute('content')
    ?? cleanText(element.textContent);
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
    .slice(0, 5);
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

function detectedLanguage(document: Document): {
  language: string;
  confidence: number;
} {
  const declared = document.documentElement.lang.trim().toLowerCase();
  if (!declared) return { language: 'und', confidence: 0 };
  return {
    language: declared.split('-')[0] || 'und',
    confidence: 1,
  };
}

export function defaultCandidateProbePolicy(): CandidateProbePolicy {
  return {
    allowBodyLinkFallback: false,
    requireRecentComment: true,
    blockCaptcha: true,
    blockAmbiguousForms: false,
    maxCommentAgeYears: 2,
    now: new Date().toISOString(),
  };
}

export function publishingCandidateProbePolicy(
  now = new Date().toISOString(),
): CandidateProbePolicy {
  return {
    allowBodyLinkFallback: true,
    requireRecentComment: false,
    blockCaptcha: false,
    blockAmbiguousForms: true,
    maxCommentAgeYears: 2,
    now,
  };
}

export async function analyzeCandidate(
  document: Document,
  policy = defaultCandidateProbePolicy(),
  pageInstanceToken: string = randomToken(),
): Promise<CandidateAnalysis> {
  const commentForms = findCommentForms(document);
  const formCount = commentForms.length;
  const captcha = hasCaptcha(document);
  if (captcha && policy.blockCaptcha !== false) {
    return skipped(document, pageInstanceToken, 'captcha', { formCount });
  }
  const warnings: CandidateWarning[] = captcha ? ['captcha'] : [];
  if (hasConsentGate(document)) {
    return skipped(
      document,
      pageInstanceToken,
      'consent_required',
      { warnings, formCount },
    );
  }
  if (
    document.querySelector('.comments-closed, [data-comments-closed="true"]')
    || /comments? (?:are|is) closed/i.test(document.body?.textContent ?? '')
  ) {
    return skipped(
      document,
      pageInstanceToken,
      'comments_closed',
      { warnings, formCount },
    );
  }

  const form = commentForms[0] ?? null;
  if (hasBlockingLoginRequirement(document, form)) {
    return skipped(
      document,
      pageInstanceToken,
      'login_required',
      { warnings, formCount },
    );
  }
  if (!form) {
    return skipped(
      document,
      pageInstanceToken,
      'no_comment_form',
      { warnings, formCount },
    );
  }
  if (formCount > 1 && policy.blockAmbiguousForms === true) {
    return skipped(
      document,
      pageInstanceToken,
      'unsupported_form',
      { warnings, formCount },
    );
  }

  const formMap = mapCommentForm(document, form);
  if (!formMap || !mappedFormIsEditable(document, form, formMap)) {
    return skipped(
      document,
      pageInstanceToken,
      'unsupported_form',
      { warnings, formCount },
    );
  }
  const hasWebsite = Boolean(formMap.selectors.website);
  if (!hasWebsite) {
    if (!policy.allowBodyLinkFallback || formMap.adapter !== 'wordpress') {
      return skipped(
        document,
        pageInstanceToken,
        'no_website_field',
        { warnings, formCount },
      );
    }
  }

  const existingComments = extractComments(document);
  const latestCommentAt = extractLatestCommentAt(document);
  const activitySkip = recentCommentDecision(
    existingComments,
    latestCommentAt,
    policy,
  );
  if (activitySkip) {
    if (policy.requireRecentComment) {
      return skipped(
        document,
        pageInstanceToken,
        activitySkip,
        { warnings, formCount },
      );
    }
    warnings.push(activitySkip as CandidateWarning);
  }

  const { title, text } = articleContext(document);
  const language = detectedLanguage(document);
  const finalUrl = normalizedDocumentUrl(document.location?.href ?? document.baseURI);
  return {
    publishable: true,
    skipReason: '',
    title,
    text,
    language: language.language,
    languageConfidence: language.confidence,
    existingComments,
    discoveredDomains: extractDiscoveredDomains(document),
    latestCommentAt,
    warnings,
    formCount,
    linkPlacement: hasWebsite ? 'website_field' : 'body_link_fallback',
    form: formMap,
    pageIdentity: {
      finalUrl,
      origin: new URL(finalUrl).origin,
      pageInstanceToken,
      articleFingerprint: await articleFingerprint({
        title,
        text,
        language: language.language,
      }),
      formFingerprint: await formFingerprint(
        formMap,
        mappedFormInstanceIdentity(document, form, formMap),
      ),
    },
  };
}

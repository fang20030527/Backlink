import type { CandidateAnalysis } from '../candidate/contracts';
import {
  containsEmailSyntax,
  containsHtmlSyntax,
  containsMarkdownLinkSyntax,
  containsUrlSyntax,
} from '../core/link-syntax';

export interface CommentQualityContext {
  minLength: number;
  maxLength: number;
  language: string;
  bannedPhrases: string[];
  existingComments: string[];
  previousComments: string[];
}

export type CommentQualityCode =
  | 'empty'
  | 'too_short'
  | 'too_long'
  | 'wrong_language'
  | 'generic_praise'
  | 'keyword_stuffing'
  | 'contains_url'
  | 'contains_email'
  | 'contains_html'
  | 'contains_markdown_link'
  | 'banned_phrase'
  | 'fabricated_experience'
  | 'duplicate';

export type CommentQualityResult =
  | { ok: true; codes: [] }
  | { ok: false; code: CommentQualityCode; codes: CommentQualityCode[] };

function words(value: string): string[] {
  return value.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
}

function jaccard(left: string, right: string): number {
  const leftWords = new Set(words(left));
  const rightWords = new Set(words(right));
  const union = new Set([...leftWords, ...rightWords]);
  if (union.size === 0) return 0;
  const intersection = [...leftWords].filter((word) => rightWords.has(word));
  return intersection.length / union.size;
}

function hasExpectedScript(value: string, language: string): boolean {
  if (language === 'und') return true;
  if (/^zh\b/iu.test(language)) return /[\u3400-\u9fff]/u.test(value);
  if (/^ja\b/iu.test(language)) return /[\u3040-\u30ff\u3400-\u9fff]/u.test(value);
  if (/^ko\b/iu.test(language)) return /[\uac00-\ud7af]/u.test(value);
  if (/^(ar|fa|ur)\b/iu.test(language)) return /[\u0600-\u06ff]/u.test(value);
  if (/^(ru|uk|bg|sr)\b/iu.test(language)) return /[\u0400-\u04ff]/u.test(value);
  if (/^(el)\b/iu.test(language)) return /[\u0370-\u03ff]/u.test(value);
  return /[A-Za-zÀ-ÖØ-öø-ÿĀ-ž]/u.test(value);
}

function isKeywordStuffed(value: string): boolean {
  const tokens = words(value);
  const counts = new Map<string, number>();
  for (const token of tokens) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return [...counts.entries()].some(([token, count]) => (
    token.length >= 4
    && count >= 4
    && count / Math.max(tokens.length, 1) > 0.2
  ));
}

const GENERIC_PRAISE = /^(?:(?:great|nice|amazing|excellent|wonderful)\s+(?:post|article)|(?:很棒|不错|精彩)的?(?:文章|分享)|(?:素晴らしい|良い)(?:記事|投稿)|(?:훌륭한|좋은)\s*(?:글|게시물))[!.。！]?(?:\s+(?:thanks for sharing|感谢分享|共有ありがとうございます)[!.。！]?)?$/iu;

function failure(code: CommentQualityCode): CommentQualityResult {
  return { ok: false, code, codes: [code] };
}

export function validateComment(
  value: string,
  context: CommentQualityContext,
): CommentQualityResult {
  const comment = value.trim();
  if (!comment) return failure('empty');
  if (comment.length < context.minLength) return failure('too_short');
  if (comment.length > context.maxLength) return failure('too_long');
  if (!hasExpectedScript(comment, context.language)) {
    return failure('wrong_language');
  }
  if (GENERIC_PRAISE.test(comment)) {
    return failure('generic_praise');
  }
  if (containsUrlSyntax(comment)) {
    return failure('contains_url');
  }
  if (containsHtmlSyntax(comment)) {
    return failure('contains_html');
  }
  if (containsMarkdownLinkSyntax(comment)) {
    return failure('contains_markdown_link');
  }
  if (containsEmailSyntax(comment)) {
    return failure('contains_email');
  }
  if (isKeywordStuffed(comment)) return failure('keyword_stuffing');
  if (context.bannedPhrases.some((phrase) => (
    comment.toLowerCase().includes(phrase.toLowerCase())
  ))) {
    return failure('banned_phrase');
  }
  if (/\b(?:i (?:have|had|used|bought|tried)|my experience|as a customer)\b/iu.test(comment)) {
    return failure('fabricated_experience');
  }
  if (
    [...context.existingComments, ...context.previousComments]
      .some((other) => jaccard(comment, other) >= 0.8)
  ) {
    return failure('duplicate');
  }
  return { ok: true, codes: [] };
}

export function validateReviewedComment(
  value: string,
  candidate: Pick<CandidateAnalysis, 'language' | 'existingComments'>,
): CommentQualityResult {
  return validateComment(value, {
    minLength: 20,
    maxLength: 1_000,
    language: candidate.language,
    bannedPhrases: [
      'buy now',
      'limited offer',
      'click here',
      'visit our website',
      'check out our site',
      'best price',
    ],
    existingComments: candidate.existingComments,
    previousComments: [],
  });
}

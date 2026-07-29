export interface CommentQualityContext {
  minLength: number;
  maxLength: number;
  language: string;
  bannedPhrases: string[];
  existingComments: string[];
  previousComments: string[];
}

export type CommentQualityResult =
  | { ok: true }
  | {
    ok: false;
    code:
      | 'empty'
      | 'too_short'
      | 'too_long'
      | 'wrong_language'
      | 'generic_praise'
      | 'keyword_stuffing'
      | 'contains_url'
      | 'banned_phrase'
      | 'duplicate';
  };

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
  if (/^(zh|ja|ko)\b/i.test(language)) {
    return /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u.test(value);
  }
  return /[A-Za-z]/.test(value);
}

function isKeywordStuffed(value: string): boolean {
  const tokens = words(value);
  const counts = new Map<string, number>();
  for (const token of tokens) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return [...counts.values()].some((count) => (
    count >= 4 && count / Math.max(tokens.length, 1) > 0.25
  ));
}

export function validateComment(
  value: string,
  context: CommentQualityContext,
): CommentQualityResult {
  const comment = value.trim();
  if (!comment) return { ok: false, code: 'empty' };
  if (comment.length < context.minLength) return { ok: false, code: 'too_short' };
  if (comment.length > context.maxLength) return { ok: false, code: 'too_long' };
  if (!hasExpectedScript(comment, context.language)) {
    return { ok: false, code: 'wrong_language' };
  }
  if (/^(great|nice|amazing|excellent) (post|article)!?.*thanks for sharing/i.test(comment)) {
    return { ok: false, code: 'generic_praise' };
  }
  if (isKeywordStuffed(comment)) {
    return { ok: false, code: 'keyword_stuffing' };
  }
  if (/\bhttps?:\/\/|\bwww\./i.test(comment)) {
    return { ok: false, code: 'contains_url' };
  }
  if (context.bannedPhrases.some((phrase) => (
    comment.toLowerCase().includes(phrase.toLowerCase())
  ))) {
    return { ok: false, code: 'banned_phrase' };
  }
  if (
    [...context.existingComments, ...context.previousComments]
      .some((other) => jaccard(comment, other) >= 0.8)
  ) {
    return { ok: false, code: 'duplicate' };
  }
  return { ok: true };
}

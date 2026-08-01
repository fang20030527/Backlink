export interface SubmissionSignals {
  url: string;
  successText: string;
  errorText: string;
  comments: string[];
  submittedCommentFound?: boolean | undefined;
  submittedLinkFound?: boolean | undefined;
  timedOut?: boolean | undefined;
}

export interface SubmissionOutcome {
  result:
    | 'published'
    | 'pending_moderation'
    | 'comment_published_link_removed'
    | 'failed'
    | 'unknown';
  resultUrl: string;
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function submittedCommentText(value: string): string {
  return value
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");
}

function commentAppeared(
  before: SubmissionSignals,
  after: SubmissionSignals,
  submittedComment: string,
): boolean {
  const normalizedComment = normalizeText(submittedCommentText(submittedComment));
  const beforeComments = new Set(before.comments.map(normalizeText));
  return after.comments
    .map(normalizeText)
    .some((comment) => (
      comment === normalizedComment && !beforeComments.has(comment)
    ));
}

function changedText(before: string, after: string): string {
  const previous = normalizeText(before);
  const current = normalizeText(after);
  return current && current !== previous ? current : '';
}

function isModerationSignal(value: string): boolean {
  return /awaiting moderation|held for moderation|pending moderation/.test(value);
}

function isSuccessSignal(value: string): boolean {
  return /comment (?:was )?(?:submitted|posted|published)|thank you for (?:your )?comment/
    .test(value);
}

/**
 * Returns true only when polling can stop without losing stronger backlink
 * evidence. A generic success banner is not terminal when a backlink is
 * expected: the page may render the final comment and author/body link a
 * moment later.
 */
export function hasSubmissionEvidence(
  before: SubmissionSignals,
  after: SubmissionSignals,
  submittedComment: string,
  expectedLinkUrl = '',
): boolean {
  const error = changedText(before.errorText, after.errorText);
  if (error) return true;

  const success = changedText(before.successText, after.successText);
  if (isModerationSignal(success)) return true;

  // `submittedCommentFound` only says that matching text exists after the
  // submission. It may have existed before as well, so it is not sufficient
  // evidence of a newly accepted comment. Require an actual before/after
  // delta to avoid treating a pre-existing duplicate as publication proof.
  const foundComment = commentAppeared(before, after, submittedComment);
  if (expectedLinkUrl) {
    return foundComment && after.submittedLinkFound === true;
  }
  return foundComment || isSuccessSignal(success);
}

export function verifySubmission(
  before: SubmissionSignals,
  after: SubmissionSignals,
  submittedComment: string,
  expectedLinkUrl = '',
): SubmissionOutcome {
  const error = changedText(before.errorText, after.errorText);
  if (error) return { result: 'failed', resultUrl: after.url };

  const success = changedText(before.successText, after.successText);
  if (isModerationSignal(success)) {
    return { result: 'pending_moderation', resultUrl: after.url };
  }

  // `submittedCommentFound` only says that matching text exists after the
  // submission. It may have existed before as well, so it is not sufficient
  // evidence of a newly accepted comment. Require an actual before/after
  // delta to avoid treating a pre-existing duplicate as publication proof.
  const foundComment = commentAppeared(before, after, submittedComment);
  if (foundComment) {
    if (expectedLinkUrl && after.submittedLinkFound !== true) {
      return {
        result: 'comment_published_link_removed',
        resultUrl: after.url,
      };
    }
    return { result: 'published', resultUrl: after.url };
  }

  // A generic success banner can confirm a comment submission only when no
  // backlink is expected. When an outbound link is part of the acceptance
  // criterion, final rendered-link evidence is required.
  if (!expectedLinkUrl && isSuccessSignal(success)) {
    return { result: 'published', resultUrl: after.url };
  }

  // Navigation, redirect, a stale success message, or a timed-out page by
  // itself is not proof that a comment or backlink was accepted.
  return { result: 'unknown', resultUrl: after.url };
}

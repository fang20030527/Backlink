export interface SubmissionSignals {
  url: string;
  successText: string;
  errorText: string;
  comments: string[];
  submittedCommentFound?: boolean;
  submittedLinkFound?: boolean;
}

export interface SubmissionOutcome {
  result:
    | 'published'
    | 'pending_moderation'
    | 'comment_published_link_removed'
    | 'unknown';
  resultUrl: string;
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function verifySubmission(
  before: SubmissionSignals,
  after: SubmissionSignals,
  submittedComment: string,
  expectedLinkUrl = '',
): SubmissionOutcome {
  if (
    expectedLinkUrl
    && after.submittedCommentFound === true
    && after.submittedLinkFound === false
  ) {
    return {
      result: 'comment_published_link_removed',
      resultUrl: after.url,
    };
  }
  const success = normalizeText(after.successText);
  if (/awaiting moderation|held for moderation|pending moderation/.test(success)) {
    return { result: 'pending_moderation', resultUrl: after.url };
  }
  if (/comment (?:was )?(?:submitted|posted)|thank you for (?:your )?comment/.test(success)) {
    return { result: 'published', resultUrl: after.url };
  }

  const normalizedComment = normalizeText(submittedComment);
  const beforeComments = new Set(before.comments.map(normalizeText));
  const commentAppeared = after.comments
    .map(normalizeText)
    .some((comment) => (
      comment === normalizedComment && !beforeComments.has(comment)
    ));
  if (commentAppeared) {
    return { result: 'published', resultUrl: after.url };
  }
  if (after.url !== before.url && !normalizeText(after.errorText)) {
    return { result: 'published', resultUrl: after.url };
  }
  return { result: 'unknown', resultUrl: '' };
}

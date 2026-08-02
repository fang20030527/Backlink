export interface SubmissionSignals {
  url: string;
  successKind: 'none' | 'success' | 'moderation' | 'other';
  successFingerprint: string;
  errorFingerprint: string;
  commentCount: number;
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

function changed(before: string, after: string): boolean {
  return Boolean(after && before !== after);
}

export function hasSubmissionEvidence(
  before: SubmissionSignals,
  after: SubmissionSignals,
  _submittedComment: string,
  expectedLinkUrl = '',
): boolean {
  if (changed(before.errorFingerprint, after.errorFingerprint)) return true;
  if (
    after.successKind === 'moderation'
    && changed(before.successFingerprint, after.successFingerprint)
  ) return true;
  const foundNewComment = (
    before.submittedCommentFound !== true
    && after.submittedCommentFound === true
  );
  if (expectedLinkUrl) {
    return foundNewComment && after.submittedLinkFound === true;
  }
  return foundNewComment || (
    after.successKind === 'success'
    && changed(before.successFingerprint, after.successFingerprint)
  );
}

export function verifySubmission(
  before: SubmissionSignals,
  after: SubmissionSignals,
  _submittedComment: string,
  expectedLinkUrl = '',
): SubmissionOutcome {
  if (changed(before.errorFingerprint, after.errorFingerprint)) {
    return { result: 'failed', resultUrl: after.url };
  }
  if (
    after.successKind === 'moderation'
    && changed(before.successFingerprint, after.successFingerprint)
  ) {
    return { result: 'pending_moderation', resultUrl: after.url };
  }
  const foundNewComment = (
    before.submittedCommentFound !== true
    && after.submittedCommentFound === true
  );
  if (foundNewComment) {
    if (expectedLinkUrl && after.submittedLinkFound !== true) {
      return {
        result: 'comment_published_link_removed',
        resultUrl: after.url,
      };
    }
    return { result: 'published', resultUrl: after.url };
  }
  if (
    !expectedLinkUrl
    && after.successKind === 'success'
    && changed(before.successFingerprint, after.successFingerprint)
  ) {
    return { result: 'published', resultUrl: after.url };
  }
  return { result: 'unknown', resultUrl: after.url };
}

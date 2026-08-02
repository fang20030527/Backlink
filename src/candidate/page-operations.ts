import { analyzeCandidate } from './analyze';
import { assertSamePageIdentity } from './context-identity';
import type {
  CandidatePageIdentity,
  CandidateProbePolicy,
} from './contracts';
import {
  atomicFill,
  type AtomicFillResult,
  type CommentFormValues,
} from './atomic-fill';

export type { AtomicFillResult, CommentFormValues } from './atomic-fill';

export function fillCommentForm(
  document: Document,
  form: Parameters<typeof atomicFill>[1],
  values: CommentFormValues,
): AtomicFillResult {
  return atomicFill(document, form, values);
}

export async function fillCommentFormForIdentity(
  document: Document,
  input: {
    expectedIdentity: CandidatePageIdentity;
    policy: CandidateProbePolicy;
    pageInstanceToken: string;
    values: CommentFormValues;
  },
): Promise<AtomicFillResult> {
  // Re-analyze inside the same Content Script operation that performs the
  // write. This closes the background-to-content TOCTOU gap: a reload,
  // navigation, article replacement or form replacement cannot reuse the
  // previously approved field map.
  const live = await analyzeCandidate(
    document,
    input.policy,
    input.pageInstanceToken,
  );
  assertSamePageIdentity(input.expectedIdentity, live.pageIdentity);
  if (!live.publishable || !live.form) throw new Error('form_changed');
  return atomicFill(document, live.form, input.values);
}

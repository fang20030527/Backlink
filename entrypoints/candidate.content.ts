import { analyzeCandidate } from '../src/candidate/analyze';
import type {
  CandidatePageIdentity,
  CandidateProbePolicy,
} from '../src/candidate/contracts';
import {
  fillCommentFormForIdentity,
  type CommentFormValues,
} from '../src/candidate/page-operations';
import { randomToken, stableId } from '../src/core/ids';

interface SubmissionSignalInput {
  submittedComment: string;
  expectedLinkUrl: string;
}

type CandidateMessage =
  | { type: 'ANALYZE_CANDIDATE'; policy?: CandidateProbePolicy }
  | {
    type: 'FILL_COMMENT_ATOMIC';
    expectedIdentity: CandidatePageIdentity;
    policy: CandidateProbePolicy;
    values: CommentFormValues;
  }
  | { type: 'SNAPSHOT_SUBMISSION_SIGNALS'; input?: SubmissionSignalInput };

function normalizeText(value: string): string {
  return value.replace(/\s+/gu, ' ').trim().toLowerCase();
}

function plainText(value: string): string {
  const template = document.createElement('template');
  template.innerHTML = value;
  return template.content.textContent ?? value;
}

function comparableUrl(value: string): string {
  const url = new URL(value, location.href);
  url.hash = '';
  if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
  return url.href;
}

function submittedCommentContainer(element: HTMLElement): HTMLElement {
  return element.closest<HTMLElement>(
    '.comment, [itemprop="comment"], li[id^="comment-"]',
  ) ?? element;
}

function signalKind(value: string): 'none' | 'success' | 'moderation' | 'other' {
  if (!value) return 'none';
  if (/awaiting moderation|held for moderation|pending moderation/i.test(value)) {
    return 'moderation';
  }
  if (/comment (?:was )?(?:submitted|posted|published)|thank you for (?:your )?comment/i.test(value)) {
    return 'success';
  }
  return 'other';
}

async function submissionSignals(input?: SubmissionSignalInput) {
  const texts = (selector: string) => [...document.querySelectorAll(selector)]
    .map((element) => element.textContent?.replace(/\s+/gu, ' ').trim() ?? '')
    .filter(Boolean);
  const successText = texts(
    '.comment-awaiting-moderation, .comment-form-success, '
    + '[role="status"], .success',
  ).join(' ');
  const errorText = texts(
    '.comment-form-error, [role="alert"], .error',
  ).join(' ');
  const commentElements = [
    ...document.querySelectorAll<HTMLElement>(
      '.comment-content, [itemprop="commentText"]',
    ),
  ];
  const submittedText = input
    ? normalizeText(plainText(input.submittedComment))
    : '';
  const submittedElement = submittedText
    ? commentElements.find((element) => (
      normalizeText(element.textContent ?? '') === submittedText
    ))
    : undefined;
  const submittedLinkFound = input?.expectedLinkUrl && submittedElement
    ? [...submittedCommentContainer(submittedElement)
      .querySelectorAll<HTMLAnchorElement>('a[href]')]
      .some((anchor) => {
        try {
          return comparableUrl(anchor.href) === comparableUrl(input.expectedLinkUrl);
        } catch {
          return false;
        }
      })
    : undefined;
  return {
    url: location.href,
    successKind: signalKind(successText),
    successFingerprint: await stableId([normalizeText(successText)]),
    errorFingerprint: await stableId([normalizeText(errorText)]),
    commentCount: commentElements.length,
    ...(input ? {
      submittedCommentFound: Boolean(submittedElement),
      submittedLinkFound: Boolean(submittedLinkFound),
    } : {}),
  };
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  registration: 'runtime',
  main() {
    const guard = globalThis as typeof globalThis & {
      __backlinkCandidateListenerInstalled?: boolean;
      __backlinkCandidatePageInstanceToken?: string;
    };
    const pageInstanceToken = guard.__backlinkCandidatePageInstanceToken
      ?? randomToken();
    guard.__backlinkCandidatePageInstanceToken = pageInstanceToken;
    if (guard.__backlinkCandidateListenerInstalled) return;
    guard.__backlinkCandidateListenerInstalled = true;

    chrome.runtime.onMessage.addListener((message: CandidateMessage) => {
      if (message.type === 'ANALYZE_CANDIDATE') {
        return analyzeCandidate(
          document,
          message.policy,
          pageInstanceToken,
        );
      }
      if (message.type === 'FILL_COMMENT_ATOMIC') {
        return fillCommentFormForIdentity(document, {
          expectedIdentity: message.expectedIdentity,
          policy: message.policy,
          pageInstanceToken,
          values: message.values,
        });
      }
      if (message.type === 'SNAPSHOT_SUBMISSION_SIGNALS') {
        return submissionSignals(message.input);
      }
      return undefined;
    });
  },
});

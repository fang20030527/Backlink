import { analyzeCandidate } from '../src/candidate/analyze';
import type {
  CandidateProbePolicy,
  CommentFormMap,
} from '../src/candidate/contracts';
import {
  clickCommentSubmit,
  fillCommentForm,
  type CommentFormValues,
} from '../src/candidate/page-operations';

type CandidateMessage =
  | { type: 'ANALYZE_CANDIDATE'; policy?: CandidateProbePolicy }
  | { type: 'FILL_COMMENT'; form: CommentFormMap; values: CommentFormValues }
  | { type: 'SUBMIT_COMMENT'; form: CommentFormMap }
  | {
    type: 'SNAPSHOT_SUBMISSION_SIGNALS';
    input?: { submittedComment: string; expectedLinkUrl: string };
  };

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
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

function submissionSignals(input?: {
  submittedComment: string;
  expectedLinkUrl: string;
}) {
  const texts = (selector: string) => [...document.querySelectorAll(selector)]
    .map((element) => element.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    .filter(Boolean);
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
    successText: texts(
      '.comment-awaiting-moderation, .comment-form-success, '
      + '[role="status"], .success',
    ).join(' '),
    errorText: texts(
      '.comment-form-error, [role="alert"], .error',
    ).join(' '),
    comments: texts('.comment-content, [itemprop="commentText"]').slice(0, 100),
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
    };
    if (guard.__backlinkCandidateListenerInstalled) return;
    guard.__backlinkCandidateListenerInstalled = true;

    chrome.runtime.onMessage.addListener((message: CandidateMessage) => {
      if (message.type === 'ANALYZE_CANDIDATE') {
        return Promise.resolve(analyzeCandidate(document, message.policy));
      }
      if (message.type === 'FILL_COMMENT') {
        fillCommentForm(document, message.form, message.values);
        return Promise.resolve({ ok: true });
      }
      if (message.type === 'SUBMIT_COMMENT') {
        clickCommentSubmit(document, message.form);
        return Promise.resolve({ ok: true });
      }
      if (message.type === 'SNAPSHOT_SUBMISSION_SIGNALS') {
        return Promise.resolve(submissionSignals(message.input));
      }
      return undefined;
    });
  },
});

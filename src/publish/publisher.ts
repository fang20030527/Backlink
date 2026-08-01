import type {
  CandidateAnalysis,
  CandidateProbePolicy,
  CommentFormMap,
} from '../candidate/contracts';
import type { CommentFormValues } from '../candidate/page-operations';
import type { ProjectConfig } from '../core/models';
import { normalizeDomain } from '../core/normalize';
import type { SubmissionOutcome, SubmissionSignals } from './verify';
import { verifySubmission } from './verify';

export interface PublishingPage {
  analyze(policy?: CandidateProbePolicy): Promise<CandidateAnalysis>;
  fill(form: CommentFormMap, values: CommentFormValues): Promise<void>;
  submit(form: CommentFormMap): Promise<void>;
  snapshotSubmissionSignals(input?: {
    submittedComment: string;
    expectedLinkUrl: string;
  }): Promise<SubmissionSignals>;
  waitForSubmissionSignals(
    before: SubmissionSignals,
    input: { submittedComment: string; expectedLinkUrl: string },
    timeoutMs?: number,
  ): Promise<SubmissionSignals>;
}

export interface PublishRateLimiter {
  reserve(
    domain: string,
    now: Date,
    delays: { globalDelayMs: number; perDomainDelayMs: number },
  ): Promise<void>;
}

export interface PublishInput {
  url: string;
  project: ProjectConfig;
  form: CommentFormMap;
  comment: string;
  policy?: CandidateProbePolicy;
  /** Must persist a unique attempt and the `submitting` state before click. */
  beforeSubmit?: () => Promise<void>;
}

export type PublishOutcome =
  | { result: 'filled' }
  | SubmissionOutcome;

function sameForm(left: CommentFormMap, right: CommentFormMap): boolean {
  return (
    left.adapter === right.adapter
    && left.confidence === right.confidence
    && left.actionUrl === right.actionUrl
    && left.method === right.method
    && JSON.stringify(left.selectors) === JSON.stringify(right.selectors)
  );
}

function validateAutomaticForm(
  expected: CommentFormMap,
  analysis: CandidateAnalysis,
  pageOrigin: string,
): CommentFormMap {
  if (!analysis.publishable || !analysis.form) {
    throw new Error(
      `Candidate is no longer publishable: ${analysis.skipReason}`,
    );
  }
  if (
    analysis.form.adapter !== 'wordpress'
    || expected.adapter !== 'wordpress'
  ) {
    throw new Error('Automatic publish supports only verified WordPress forms');
  }
  if (!analysis.form.actionUrl || !expected.actionUrl) {
    throw new Error('Automatic publish requires a verified form action');
  }
  if (
    analysis.form.confidence < 0.95
    || !sameForm(analysis.form, expected)
  ) {
    throw new Error('Automatic publish form changed or confidence is below 0.95');
  }
  if (analysis.form.method !== 'post') {
    throw new Error('Automatic publish requires a POST comment form');
  }
  let action: URL;
  try {
    action = new URL(analysis.form.actionUrl);
  } catch {
    throw new Error('Automatic publish form action is invalid');
  }
  if (!['http:', 'https:'].includes(action.protocol) || action.origin !== pageOrigin) {
    throw new Error('Automatic publish form action crosses the candidate origin');
  }
  return analysis.form;
}

function validateAutomaticLocation(
  requestedUrl: string,
  currentUrl: string,
  allowlistedDomains: string[],
): { domain: string; origin: string } {
  const requested = new URL(requestedUrl);
  const current = new URL(currentUrl);
  if (current.origin !== requested.origin) {
    throw new Error('Candidate redirected to a different origin before submit');
  }
  const domain = normalizeDomain(current.href);
  const allowlist = allowlistedDomains.map(normalizeDomain);
  if (!allowlist.includes(domain)) {
    throw new Error(`Automatic publish domain is not allowlisted: ${domain}`);
  }
  return { domain, origin: current.origin };
}

export class Publisher {
  private submitting = false;

  constructor(
    private readonly page: PublishingPage,
    private readonly rateLimiter: PublishRateLimiter,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async publish(input: PublishInput): Promise<PublishOutcome> {
    if (input.project.publishMode === 'manual') {
      // Manual mode stops at the review record. The page is filled only after
      // the user approves the generated comment in the Side Panel.
      return { result: 'filled' };
    }

    if (!input.beforeSubmit) {
      throw new Error('Automatic publish requires a persistent submission attempt');
    }
    if (this.submitting) {
      throw new Error('A comment submission is already in progress');
    }

    const initialSignals = await this.page.snapshotSubmissionSignals();
    const initialLocation = validateAutomaticLocation(
      input.url,
      initialSignals.url,
      input.project.allowlistedDomains,
    );
    validateAutomaticForm(
      input.form,
      await this.page.analyze(input.policy),
      initialLocation.origin,
    );

    this.submitting = true;
    try {
      await this.rateLimiter.reserve(initialLocation.domain, this.clock(), {
        globalDelayMs: input.project.globalDelayMs,
        perDomainDelayMs: input.project.perDomainDelayMs,
      });

      // Revalidate after any rate-limit wait. The page may have navigated or
      // replaced its form while the service worker was sleeping.
      const before = await this.page.snapshotSubmissionSignals();
      const currentLocation = validateAutomaticLocation(
        input.url,
        before.url,
        input.project.allowlistedDomains,
      );
      const liveForm = validateAutomaticForm(
        input.form,
        await this.page.analyze(input.policy),
        currentLocation.origin,
      );

      await this.page.fill(liveForm, {
        author: input.project.authorName,
        email: input.project.authorEmail,
        website: input.project.siteUrl,
        comment: input.comment,
      });
      const baseline = await this.page.snapshotSubmissionSignals();

      // This transition must be durable. If it fails, no click is dispatched.
      await input.beforeSubmit();
      await this.page.submit(liveForm);

      const expectedLinkUrl = input.project.siteUrl;
      const after = await this.page.waitForSubmissionSignals(baseline, {
        submittedComment: input.comment,
        expectedLinkUrl,
      });
      return verifySubmission(
        baseline,
        after,
        input.comment,
        expectedLinkUrl,
      );
    } finally {
      this.submitting = false;
    }
  }
}

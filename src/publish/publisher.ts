import type { CommentFormMap } from '../candidate/contracts';
import type { CommentFormValues } from '../candidate/page-operations';
import type { ProjectConfig } from '../core/models';
import { normalizeDomain } from '../core/normalize';
import type { SubmissionOutcome, SubmissionSignals } from './verify';
import { verifySubmission } from './verify';

export interface PublishingPage {
  fill(form: CommentFormMap, values: CommentFormValues): Promise<void>;
  submit(form: CommentFormMap): Promise<void>;
  snapshotSubmissionSignals(input?: {
    submittedComment: string;
    expectedLinkUrl: string;
  }): Promise<SubmissionSignals>;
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
}

export type PublishOutcome =
  | { result: 'filled' }
  | SubmissionOutcome;

export class Publisher {
  private submitting = false;

  constructor(
    private readonly page: PublishingPage,
    private readonly rateLimiter: PublishRateLimiter,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async publish(input: PublishInput): Promise<PublishOutcome> {
    await this.page.fill(input.form, {
      author: input.project.authorName,
      email: input.project.authorEmail,
      website: input.project.siteUrl,
      comment: input.comment,
    });

    if (input.project.publishMode === 'manual') {
      return { result: 'filled' };
    }

    const domain = normalizeDomain(input.url);
    const allowlist = input.project.allowlistedDomains.map(normalizeDomain);
    if (!allowlist.includes(domain)) {
      throw new Error(`Automatic publish domain is not allowlisted: ${domain}`);
    }
    if (input.form.confidence < 0.95) {
      throw new Error('Automatic publish form confidence is below 0.95');
    }
    if (this.submitting) {
      throw new Error('A comment submission is already in progress');
    }

    this.submitting = true;
    try {
      await this.rateLimiter.reserve(domain, this.clock(), {
        globalDelayMs: input.project.globalDelayMs,
        perDomainDelayMs: input.project.perDomainDelayMs,
      });
      const before = await this.page.snapshotSubmissionSignals();
      await this.page.submit(input.form);
      const expectedLinkUrl = input.form.selectors.website
        ? ''
        : input.project.siteUrl;
      const after = await this.page.snapshotSubmissionSignals({
        submittedComment: input.comment,
        expectedLinkUrl,
      });
      return verifySubmission(
        before,
        after,
        input.comment,
        expectedLinkUrl,
      );
    } finally {
      this.submitting = false;
    }
  }
}

import { AiClient } from '../ai/client';
import {
  AiRequestError,
  toAiDiagnosticDetails,
} from '../ai/errors';
import { stableId } from '../core/ids';
import type {
  BacklinkQueueRow,
  ProjectConfig,
  PublishedLogRow,
  QueueStatus,
} from '../core/models';
import { Publisher } from '../publish/publisher';
import { PublishingHandoff } from '../publish/handoff';
import { RateLimiter } from '../publish/rate-limit';
import type { SubmissionOutcome } from '../publish/verify';
import { verifySubmission } from '../publish/verify';
import type {
  WorkflowStoreProvider,
  WorkflowStores,
} from '../storage/contracts';
import { WorkflowRunner } from '../workflow/runner';
import { CommentGenerator } from '../workflow/comment-generator';
import type { AuditRecord, AuditStore } from '../workflow/audits';
import type { CandidateTabGateway } from './candidate-tab';
import type { DiagnosticLog } from './diagnostics';
import type { SettingsStore } from './settings';
import type { ChromeRateLimitStore } from './chrome-storage';

interface WorkflowServiceOptions {
  instanceId: string;
  stores: WorkflowStoreProvider;
  settings: SettingsStore;
  audits: AuditStore;
  candidate: CandidateTabGateway;
  diagnostics: DiagnosticLog;
  rateLimitStore: ChromeRateLimitStore;
}

interface ConfiguredContext {
  project: ProjectConfig;
  stores: WorkflowStores;
}

function statusForSubmissionOutcome(outcome: SubmissionOutcome): QueueStatus {
  switch (outcome.result) {
    case 'published': return 'published';
    case 'pending_moderation': return 'pending_moderation';
    case 'comment_published_link_removed':
      return 'comment_published_link_removed';
    case 'unknown': return 'submission_unknown';
    case 'failed': return 'failed';
  }
}

export class WorkflowService {
  private wakePromise: Promise<void> | null = null;

  constructor(private readonly options: WorkflowServiceOptions) {}

  async queueRows(): Promise<BacklinkQueueRow[]> {
    const configured = await this.configured();
    return configured
      ? (await configured.stores.queue.list()).filter(
        (row) => row.projectId === configured.project.id,
      )
      : [];
  }

  async skipFilled(id: string): Promise<void> {
    const configured = await this.configured();
    if (!configured) throw new Error('当前数据存储未配置');
    await configured.stores.queue.transition(
      id,
      'filled',
      'skipped',
      { skipReason: 'user_skipped' },
    );
  }

  async addLibraryRecordsToQueue(
    ids: string[],
    projectId?: string,
  ): Promise<number> {
    const configured = await this.configured();
    if (!configured) throw new Error('当前数据存储未配置');
    const resolvedProjectId = projectId ?? configured.project.id;
    return new PublishingHandoff(
      configured.stores.library,
      configured.stores.queue,
    ).add(ids, resolvedProjectId);
  }

  wake(): Promise<void> {
    if (this.wakePromise) return this.wakePromise;
    this.wakePromise = this.runWake().finally(() => {
      this.wakePromise = null;
    });
    return this.wakePromise;
  }

  async regenerate(record: AuditRecord): Promise<void> {
    const project = await this.options.settings.getProject(record.projectId);
    if (!project) throw new Error(`Project not found: ${record.projectId}`);
    const analysis = await this.options.candidate.analyze(record.url, {
      allowBodyLinkFallback: project.allowBodyLinkFallback,
      requireRecentComment: true,
      maxCommentAgeYears: 2,
      now: new Date().toISOString(),
    });
    if (!analysis.publishable || !analysis.form) {
      throw new Error(`Candidate can no longer be filled: ${analysis.skipReason}`);
    }
    const comment = await this.commentGenerator().generate(
      this.taskForAudit(record),
      analysis,
      project,
    );
    const refreshed: AuditRecord = {
      ...record,
      language: analysis.language,
      adapter: analysis.form.adapter,
      title: analysis.title,
      comment,
      form: analysis.form,
    };
    delete refreshed.submissionBaseline;
    delete refreshed.filledAt;
    await this.options.audits.save(refreshed);
  }

  async verifyFilled(record: AuditRecord): Promise<SubmissionOutcome> {
    if (!record.submissionBaseline || !record.filledAt) {
      throw new Error('请先填入页面并由你本人明确提交评论');
    }
    const [project, app] = await Promise.all([
      this.options.settings.getProject(record.projectId),
      this.options.settings.getAppSettings(),
    ]);
    if (!project) throw new Error(`Project not found: ${record.projectId}`);
    const stores = (await this.options.stores.forSettings(app)).stores;
    const after = await this.options.candidate.verifyManualSubmission(
      record.url,
      record.submissionBaseline,
      {
        submittedComment: record.comment,
        expectedLinkUrl: project.siteUrl,
      },
    );
    const outcome = verifySubmission(
      record.submissionBaseline,
      after,
      record.comment,
      project.siteUrl,
    );
    const now = new Date();
    const declaredSubmittedAt = now.toISOString();
    const status = statusForSubmissionOutcome(outcome);
    await stores.queue.transition(record.id, 'filled', status, {}, now);

    const log: PublishedLogRow = {
      id: await stableId([
        record.id,
        declaredSubmittedAt,
        outcome.result,
      ]),
      queueId: record.id,
      projectId: record.projectId,
      url: record.url,
      mode: 'manual',
      comment: record.comment,
      submittedAt: declaredSubmittedAt,
      result: outcome.result,
      resultUrl: outcome.resultUrl,
    };
    try {
      await stores.logs.append(log);
    } catch (error) {
      await this.options.diagnostics.add(
        'error',
        'manual_submission_log_failed',
        {
          queueId: record.id,
          result: outcome.result,
        },
      );
    }
    await this.options.audits.remove(record.id);
    return outcome;
  }

  private async runWake(): Promise<void> {
    const configured = await this.configured();
    if (!configured) return;
    await this.recoverInterruptedSubmissions(configured);

    const app = await this.options.settings.getAppSettings();
    if (!app.publishingRunning) return;

    const runner = new WorkflowRunner({
      instanceId: this.options.instanceId,
      projectId: configured.project.id,
      queue: configured.stores.queue,
      projects: { get: (id) => this.options.settings.getProject(id) },
      candidate: this.options.candidate,
      comments: this.commentGenerator(),
      publisher: {
        publish: (input) => new Publisher(
          this.options.candidate.pageFor(input.url),
          new RateLimiter(this.options.rateLimitStore),
        ).publish(input),
      },
      logs: configured.stores.logs,
      domains: configured.stores.domains,
      audits: this.options.audits,
      state: {
        isPaused: async () => !(
          await this.options.settings.getAppSettings()
        ).publishingRunning,
      },
      errors: {
        record: (error, task) => this.recordWorkflowError(error, task),
      },
      clock: () => new Date(),
    });
    await runner.runBatch(10);
  }

  private async recoverInterruptedSubmissions(
    configured: ConfiguredContext,
  ): Promise<void> {
    const now = new Date();
    const interrupted = (await configured.stores.queue.list()).filter((row) => (
      row.projectId === configured.project.id
      && row.status === 'submitting'
      && (
        row.claimedBy === this.options.instanceId
        || !row.leaseUntil
        || Number.isNaN(Date.parse(row.leaseUntil))
        || Date.parse(row.leaseUntil) <= now.getTime()
      )
    ));
    for (const row of interrupted) {
      await configured.stores.queue.transition(
        row.id,
        'submitting',
        'submission_unknown',
        {
          claimedBy: '',
          leaseUntil: '',
          ...(row.claimedBy ? { expectedClaimedBy: row.claimedBy } : {}),
        },
        now,
      );
      await this.options.diagnostics.add(
        'warning',
        'submission_interrupted_no_retry',
        {
          queueId: row.id,
          attemptId: row.submissionAttemptId ?? '',
        },
      );
    }
  }

  private async recordWorkflowError(
    error: unknown,
    task: BacklinkQueueRow,
  ): Promise<void> {
    if (error instanceof AiRequestError) {
      await this.options.diagnostics.add(
        'error',
        'ai_request_failed',
        toAiDiagnosticDetails(error),
      );
      return;
    }
    await this.options.diagnostics.add('error', 'workflow_task_failed', {
      queueId: task.id,
      host: new URL(task.url).hostname,
      message: error instanceof Error ? error.message : String(error),
    });
  }

  private async configured(): Promise<ConfiguredContext | null> {
    const app = await this.options.settings.getAppSettings();
    if (!app.activeProjectId) return null;
    const project = await this.options.settings.getProject(app.activeProjectId);
    if (!project) return null;
    const resolved = await this.options.stores.forSettings(app);
    return {
      project,
      stores: resolved.stores,
    };
  }

  private commentGenerator(): CommentGenerator {
    return new CommentGenerator(
      new AiClient(),
      async () => (await this.options.settings.getAppSettings()).aiApiKey,
    );
  }

  private taskForAudit(record: AuditRecord): BacklinkQueueRow {
    return {
      id: record.id,
      projectId: record.projectId,
      url: record.url,
      sourceDomain: record.domain,
      sourceType: 'recursive',
      referrerUrl: '',
      pageType: 'blog_comment',
      status: 'filled',
      skipReason: '',
      claimedBy: '',
      leaseUntil: '',
      libraryRecordId: '',
      collectionTaskId: '',
      linkPlacement: '',
      createdAt: record.createdAt,
      updatedAt: record.createdAt,
    };
  }
}

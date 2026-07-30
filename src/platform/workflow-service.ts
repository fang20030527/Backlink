import { AiClient } from '../ai/client';
import {
  AiRequestError,
  toAiDiagnosticDetails,
} from '../ai/errors';
import type { BacklinkQueueRow, ProjectConfig } from '../core/models';
import { Publisher } from '../publish/publisher';
import { PublishingHandoff } from '../publish/handoff';
import { RateLimiter } from '../publish/rate-limit';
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

export class WorkflowService {
  private wakePromise: Promise<void> | null = null;

  constructor(private readonly options: WorkflowServiceOptions) {}

  async queueRows(): Promise<BacklinkQueueRow[]> {
    const configured = await this.configured();
    return configured ? configured.stores.queue.list() : [];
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
    const analysis = await this.options.candidate.analyze(record.url);
    if (!analysis.publishable || !analysis.form) {
      throw new Error(`Candidate can no longer be filled: ${analysis.skipReason}`);
    }
    const comment = await this.commentGenerator().generate(
      this.taskForAudit(record),
      analysis,
      project,
    );
    await this.options.audits.save({
      ...record,
      language: analysis.language,
      adapter: analysis.form.adapter,
      title: analysis.title,
      comment,
      form: analysis.form,
    });
  }

  private async runWake(): Promise<void> {
    const app = await this.options.settings.getAppSettings();
    if (!app.publishingRunning) return;
    const configured = await this.configured();
    if (!configured) return;

    const runner = new WorkflowRunner({
      instanceId: this.options.instanceId,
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
      url: task.url,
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

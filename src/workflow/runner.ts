import { AiRequestError } from '../ai/errors';
import type {
  AnalyzedCandidate,
  CandidateProbePolicy,
} from '../candidate/contracts';
import type { BacklinkQueueRow } from '../core/models';
import {
  isCompleteProjectProfile,
  profileDigest,
  type ProjectRecord,
} from '../projects/profile';
import type { QueueStore, StoreRef } from '../storage/contracts';
import type { AuditRecordV2 } from './audits';
import {
  CommentQualityError,
  type AiRuntimeSettings,
} from './comment-generator';

interface WorkflowDependencies {
  instanceId: string;
  projectId: string;
  storeRef: StoreRef;
  aiSettings: AiRuntimeSettings;
  queue: Pick<QueueStore, 'claimNext' | 'transition'>;
  projects: { get(id: string): Promise<ProjectRecord | undefined> };
  candidate: {
    analyze(
      url: string,
      policy?: CandidateProbePolicy,
    ): Promise<AnalyzedCandidate>;
  };
  comments: {
    generate(
      task: BacklinkQueueRow,
      analysis: AnalyzedCandidate,
      project: ProjectRecord['profile'],
      aiSettings: AiRuntimeSettings,
    ): Promise<string>;
  };
  audits: {
    save(record: AuditRecordV2): Promise<unknown>;
    remove(id: string): Promise<unknown>;
  };
  errors?: {
    record(error: unknown, task: BacklinkQueueRow): Promise<unknown>;
  };
  state: {
    isPaused(): Promise<boolean>;
    pause(): Promise<void>;
  };
  clock: () => Date;
}

function isRecoverable(error: unknown): boolean {
  if (error instanceof CommentQualityError) return false;
  if (error instanceof AiRequestError) return true;
  if (error instanceof TypeError) return true;
  const message = error instanceof Error ? error.message : String(error);
  return [
    'ai_not_configured',
    'candidate_permission_missing',
    'project_incomplete',
    'audit_persistence_failed',
    'storage_context_unavailable',
    'target_document_unavailable',
    'target_tab_missing',
    'queue_persistence_failed',
  ].includes(message);
}

export class WorkflowRunner {
  constructor(private readonly dependencies: WorkflowDependencies) {}

  async runOne(): Promise<'idle' | 'skipped' | 'processed' | 'paused'> {
    if (await this.dependencies.state.isPaused()) return 'idle';
    const now = this.dependencies.clock();
    const task = await this.dependencies.queue.claimNext(
      this.dependencies.instanceId,
      now,
      this.dependencies.projectId,
    );
    if (!task) return 'idle';

    await this.dependencies.queue.transition(
      task.id,
      'claimed',
      'processing',
      { expectedClaimedBy: this.dependencies.instanceId },
    );
    try {
      const project = await this.dependencies.projects.get(task.projectId);
      if (!isCompleteProjectProfile(project)) {
        throw new Error('project_incomplete');
      }
      const policy: CandidateProbePolicy = {
        allowBodyLinkFallback: true,
        requireRecentComment: true,
        maxCommentAgeYears: 2,
        now: now.toISOString(),
      };
      const analysis = await this.dependencies.candidate.analyze(task.url, policy);
      if (!analysis.publishable) {
        await this.dependencies.queue.transition(
          task.id,
          'processing',
          'skipped',
          {
            skipReason: analysis.skipReason,
            claimedBy: '',
            leaseUntil: '',
            expectedClaimedBy: this.dependencies.instanceId,
          },
        );
        return 'skipped';
      }
      if (!analysis.form) throw new Error('Publishable candidate has no form map');

      const commentBody = await this.dependencies.comments.generate(
        task,
        analysis,
        project.profile,
        this.dependencies.aiSettings,
      );
      const createdAt = this.dependencies.clock().toISOString();
      const record: AuditRecordV2 = {
        schemaVersion: 2,
        id: task.id,
        projectId: task.projectId,
        storeRef: this.dependencies.storeRef,
        profileRevision: project.profile.profileRevision,
        profileDigest: await profileDigest(project.profile),
        requestedUrl: analysis.requestedUrl,
        finalUrl: analysis.pageIdentity.finalUrl,
        origin: analysis.pageIdentity.origin,
        tabId: analysis.tabId,
        pageInstanceToken: analysis.pageIdentity.pageInstanceToken,
        articleTitle: analysis.title,
        language: analysis.language,
        languageConfidence: analysis.languageConfidence,
        excerpt: analysis.text.slice(0, 1_000),
        articleFingerprint: analysis.pageIdentity.articleFingerprint,
        form: analysis.form,
        formFingerprint: analysis.pageIdentity.formFingerprint,
        linkPlacement: this.requireLinkPlacement(analysis.linkPlacement),
        commentBody,
        qualityCodes: ['generated_quality_passed'],
        createdAt,
        updatedAt: createdAt,
      };
      try {
        await this.dependencies.audits.save(record);
      } catch {
        throw new Error('audit_persistence_failed');
      }
      try {
        await this.dependencies.queue.transition(
          task.id,
          'processing',
          'filled',
          {
            claimedBy: '',
            leaseUntil: '',
            expectedClaimedBy: this.dependencies.instanceId,
          },
        );
      } catch {
        // Keep the already-persisted review. A remote queue transition can be
        // applied even when its response is lost; deleting the audit here
        // could otherwise leave an ambiguous `filled` row with no review.
        // Retrying by the same ID is idempotent and replaces this record.
        throw new Error('queue_persistence_failed');
      }
      return 'processed';
    } catch (error) {
      await this.dependencies.errors?.record(error, task).catch(() => undefined);
      const recoverable = isRecoverable(error);
      await this.dependencies.queue.transition(
        task.id,
        'processing',
        recoverable ? 'pending' : 'failed',
        {
          claimedBy: '',
          leaseUntil: '',
          expectedClaimedBy: this.dependencies.instanceId,
        },
      ).catch(() => undefined);
      if (recoverable) {
        await this.dependencies.state.pause();
        return 'paused';
      }
      return 'processed';
    }
  }


  private requireLinkPlacement(value: string): 'website_field' | 'body_link_fallback' {
    if (value === 'website_field' || value === 'body_link_fallback') return value;
    throw new Error('Publishable candidate has no safe link placement');
  }

  async runBatch(maxTasks = 10): Promise<void> {
    for (let index = 0; index < maxTasks; index += 1) {
      const result = await this.runOne();
      if (result === 'idle' || result === 'paused') break;
    }
  }
}

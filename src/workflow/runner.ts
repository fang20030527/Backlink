import type {
  CandidateAnalysis,
  CandidateProbePolicy,
} from '../candidate/contracts';
import { stableId } from '../core/ids';
import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  ProjectConfig,
  PublishedLogRow,
  QueueStatus,
} from '../core/models';
import type { PublishOutcome } from '../publish/publisher';
import {
  formatForAdapter,
  renderSingleBodyLink,
} from '../publish/link-renderer';
import type { QueueStore } from '../storage/contracts';
import type { AuditRecord } from './audits';

interface WorkflowDependencies {
  instanceId: string;
  projectId: string;
  queue: Pick<QueueStore, 'claimNext' | 'transition'>;
  projects: { get(id: string): Promise<ProjectConfig | undefined> };
  candidate: {
    analyze(
      url: string,
      policy?: CandidateProbePolicy,
    ): Promise<CandidateAnalysis>;
  };
  comments: {
    generate(
      task: BacklinkQueueRow,
      analysis: CandidateAnalysis,
      project: ProjectConfig,
    ): Promise<string>;
  };
  publisher: {
    publish(input: {
      url: string;
      project: ProjectConfig;
      form: NonNullable<CandidateAnalysis['form']>;
      comment: string;
      policy: CandidateProbePolicy;
      beforeSubmit: () => Promise<void>;
    }): Promise<PublishOutcome>;
  };
  logs: { append(row: PublishedLogRow): Promise<unknown> };
  domains: { upsert(rows: DiscoveredDomainRow[]): Promise<unknown> };
  audits: { save(record: AuditRecord): Promise<unknown> };
  errors?: {
    record(error: unknown, task: BacklinkQueueRow): Promise<unknown>;
  };
  state: { isPaused(): Promise<boolean> };
  clock: () => Date;
  idFactory?: () => string;
}

function queueStatusForOutcome(
  outcome: Exclude<PublishOutcome, { result: 'filled' }>,
): QueueStatus {
  switch (outcome.result) {
    case 'published': return 'published';
    case 'pending_moderation': return 'pending_moderation';
    case 'comment_published_link_removed':
      return 'comment_published_link_removed';
    case 'unknown': return 'submission_unknown';
    case 'failed': return 'failed';
  }
}

export class WorkflowRunner {
  constructor(private readonly dependencies: WorkflowDependencies) {}

  async runOne(): Promise<'idle' | 'skipped' | 'processed'> {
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
    const execution = { activeStatus: 'processing' as QueueStatus };
    try {
      const project = await this.dependencies.projects.get(task.projectId);
      if (!project) throw new Error(`Project not found: ${task.projectId}`);
      const policy: CandidateProbePolicy = {
        allowBodyLinkFallback: project.allowBodyLinkFallback,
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

      const generatedComment = await this.dependencies.comments.generate(
        task,
        analysis,
        project,
      );
      const comment = analysis.linkPlacement === 'body_link_fallback'
        ? renderSingleBodyLink(generatedComment, {
          format: formatForAdapter(analysis.form.adapter),
          url: project.siteUrl,
          anchorText: project.name,
        })
        : generatedComment;
      const outcome = await this.dependencies.publisher.publish({
        url: task.url,
        project,
        form: analysis.form,
        comment,
        policy,
        beforeSubmit: async () => {
          const attemptStartedAt = this.dependencies.clock();
          await this.dependencies.queue.transition(
            task.id,
            'processing',
            'submitting',
            {
              submissionAttemptId: this.dependencies.idFactory?.()
                ?? crypto.randomUUID(),
              submissionStartedAt: attemptStartedAt.toISOString(),
              expectedClaimedBy: this.dependencies.instanceId,
            },
            attemptStartedAt,
          );
          execution.activeStatus = 'submitting';
        },
      });
      await this.persistOutcome(
        task,
        project,
        analysis,
        comment,
        outcome,
        execution.activeStatus,
      );
      return 'processed';
    } catch (error) {
      await this.dependencies.errors?.record(error, task);
      const terminal: QueueStatus = execution.activeStatus === 'submitting'
        ? 'submission_unknown'
        : 'failed';
      await this.dependencies.queue.transition(
        task.id,
        execution.activeStatus,
        terminal,
        {
          claimedBy: '',
          leaseUntil: '',
          expectedClaimedBy: this.dependencies.instanceId,
        },
      ).catch(() => undefined);
      return 'processed';
    }
  }

  async runBatch(maxTasks = 10): Promise<void> {
    for (let index = 0; index < maxTasks; index += 1) {
      if (await this.runOne() === 'idle') break;
    }
  }

  private async persistOutcome(
    task: BacklinkQueueRow,
    project: ProjectConfig,
    analysis: CandidateAnalysis,
    comment: string,
    outcome: PublishOutcome,
    activeStatus: QueueStatus,
  ): Promise<void> {
    if (outcome.result === 'filled') {
      if (!analysis.form) throw new Error('Filled candidate has no form map');
      await this.dependencies.audits.save({
        id: task.id,
        projectId: task.projectId,
        url: task.url,
        domain: new URL(task.url).hostname,
        language: analysis.language,
        adapter: analysis.form.adapter,
        title: analysis.title,
        comment,
        checks: analysis.linkPlacement === 'body_link_fallback'
          ? ['语言一致', '正文仅一个链接', '相关性检查通过']
          : ['语言一致', '无正文链接', '相关性检查通过'],
        form: analysis.form,
        createdAt: this.dependencies.clock().toISOString(),
      });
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
      return;
    }

    if (activeStatus !== 'submitting') {
      throw new Error('Automatic outcome has no persisted submission attempt');
    }
    const now = this.dependencies.clock();
    await this.dependencies.logs.append({
      id: await stableId([task.id, now.toISOString(), outcome.result]),
      queueId: task.id,
      projectId: task.projectId,
      url: task.url,
      mode: project.publishMode,
      comment,
      submittedAt: now.toISOString(),
      result: outcome.result,
      resultUrl: outcome.resultUrl,
    });

    const terminal = queueStatusForOutcome(outcome);
    await this.dependencies.queue.transition(
      task.id,
      'submitting',
      terminal,
      {
        claimedBy: '',
        leaseUntil: '',
        expectedClaimedBy: this.dependencies.instanceId,
      },
    );
    if (terminal !== 'published') return;

    const domains = await Promise.all(
      analysis.discoveredDomains.map(async (domain): Promise<DiscoveredDomainRow> => ({
        id: await stableId([task.projectId, domain]),
        projectId: task.projectId,
        domain,
        sourceUrl: task.url,
        sourceProvider: project.discoveryProvider,
        status: 'new',
        skipReason: '',
        claimedBy: '',
        leaseUntil: '',
        discoveredAt: now.toISOString(),
        updatedAt: now.toISOString(),
      })),
    );
    if (domains.length > 0) await this.dependencies.domains.upsert(domains);
  }
}

import type { ProjectProfile } from '../projects/profile';
import { stableId } from '../core/ids';
import { normalizeUrl } from '../core/normalize';
import type { MirrorSessionStore } from '../platform/mirror-session-store';
import { CollectionCaptureInbox } from './capture-inbox';
import type {
  BacklinkLibraryStore,
  CandidateProbe,
  CollectionTaskStore,
  MirrorTabDriver,
} from './contracts';
import type {
  BacklinkLibraryRecord,
  CapturedSemrushRow,
  CollectionTask,
} from './models';
import {
  buildProbeBatchPlan,
  dedupeAfterEligible,
  prepareInitialProbeRecords,
} from './probe-plan';
import { filterSemrushRow } from './semrush-filter';
import { parseSemrushResponse } from './semrush-response';
import { scoreArticleUrl } from './url-ranking';

export interface CollectionRunnerDependencies {
  tasks: CollectionTaskStore;
  library: BacklinkLibraryStore;
  mirror: MirrorTabDriver;
  sessions: MirrorSessionStore;
  inbox: CollectionCaptureInbox;
  candidate: CandidateProbe;
  project: ProjectProfile;
  clock: () => Date;
  captureTimeoutMs: number;
}

function normalizeUrlOrRaw(rawUrl: string): string {
  try {
    return normalizeUrl(rawUrl);
  } catch {
    return rawUrl.trim();
  }
}

function sourceDomain(row: CapturedSemrushRow): string {
  if (row.sourceDomain.trim()) return row.sourceDomain.trim().toLowerCase();
  try {
    return new URL(row.sourceUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function targetDomain(task: CollectionTask): string {
  const domain = task.targetDomains[task.currentTargetIndex];
  if (!domain) throw new Error('collection_target_missing');
  return domain;
}

function reconcileProbeCounts(
  task: CollectionTask,
  records: BacklinkLibraryRecord[],
): CollectionTask {
  const taskRecords = records.filter((record) => (
    record.collectionTaskId === task.id
  ));
  return {
    ...task,
    storedCount: taskRecords.length,
    eligibleCount: taskRecords.filter(
      ({ state }) => state === 'eligible',
    ).length,
    filteredCount: taskRecords.filter(
      ({ state }) => state === 'filtered_out' || state === 'ineligible',
    ).length,
  };
}

export class CollectionRunner {
  constructor(private readonly dependencies: CollectionRunnerDependencies) {}

  async run(task: CollectionTask): Promise<CollectionTask> {
    if (task.status === 'collecting') return this.collectOnePage(task);
    if (task.status === 'probing') return this.probeBatch(task);
    return task;
  }

  private async collectOnePage(task: CollectionTask): Promise<CollectionTask> {
    const domain = targetDomain(task);
    const existing = (await this.dependencies.library.list(task.projectId))
      .filter((row) => (
        row.collectionTaskId === task.id
        && row.targetDomain === domain
      ));
    if (
      existing.length >= task.maxRows
      || task.currentPage > task.maxPages
      || task.consecutiveEmptyPages >= 2
    ) {
      return this.finishTargetCollection(task);
    }

    const session = await this.dependencies.sessions.get();
    if (!session || session.taskId !== task.id) {
      throw new Error('mirror_session_missing');
    }
    this.dependencies.inbox.begin(session.sessionId);
    if (task.currentPage === 1) {
      await this.dependencies.mirror.queryDomain(
        session.workTabId,
        domain,
      );
    } else {
      const result = await this.dependencies.mirror.nextPage(
        session.workTabId,
      );
      if (result === 'done') return this.finishTargetCollection(task);
    }

    const json = await this.dependencies.inbox.wait(
      session.sessionId,
      this.dependencies.captureTimeoutMs,
    );
    return this.persistCapturedPage(task, existing, json);
  }

  private async persistCapturedPage(
    task: CollectionTask,
    existing: BacklinkLibraryRecord[],
    json: unknown,
  ): Promise<CollectionTask> {
    const now = this.dependencies.clock().toISOString();
    const domain = targetDomain(task);
    const parsed = parseSemrushResponse(json);
    const existingIds = new Set(existing.map((row) => row.id));
    const remaining = Math.max(0, task.maxRows - existing.length);
    const records: BacklinkLibraryRecord[] = [];
    let newFirstLayerCandidates = 0;

    for (const row of parsed.slice(0, remaining)) {
      const id = await stableId([
        task.id,
        task.projectId,
        domain,
        normalizeUrlOrRaw(row.sourceUrl),
      ]);
      if (existingIds.has(id)) continue;

      const firstLayer = filterSemrushRow(
        row,
        this.dependencies.project.legacySpamDomainTokens,
      );
      const urlDecision = firstLayer.keep
        ? scoreArticleUrl(row.sourceUrl)
        : null;
      const keep = firstLayer.keep && urlDecision?.keep === true;
      const filterReason = firstLayer.keep
        ? (urlDecision?.reason ?? '')
        : firstLayer.reason;
      if (keep) newFirstLayerCandidates += 1;
      records.push({
        ...row,
        id,
        collectionTaskId: task.id,
        projectId: task.projectId,
        targetDomain: domain,
        sourceDomain: sourceDomain(row),
        urlScore: urlDecision?.score ?? 0,
        state: keep ? 'awaiting_probe' : 'filtered_out',
        filterReason,
        dedupeWinnerId: '',
        pageTitle: '',
        commentAdapter: '',
        latestCommentAt: '',
        linkPlacement: '',
        probedAt: '',
        createdAt: now,
        updatedAt: now,
      });
      existingIds.add(id);
    }
    if (records.length > 0) {
      await this.dependencies.library.upsert(records);
    }

    const filteredAdded = records.filter(
      ({ state }) => state === 'filtered_out',
    ).length;
    const next: CollectionTask = {
      ...task,
      currentPage: task.currentPage + 1,
      capturedCount: task.capturedCount + parsed.length,
      storedCount: (task.storedCount ?? existing.length) + records.length,
      filteredCount: task.filteredCount + filteredAdded,
      consecutiveEmptyPages: newFirstLayerCandidates === 0
        ? task.consecutiveEmptyPages + 1
        : 0,
      updatedAt: now,
    };
    const targetCount = existing.length + records.length;
    if (
      task.currentPage >= task.maxPages
      || targetCount >= task.maxRows
      || next.consecutiveEmptyPages >= 2
    ) {
      return this.finishTargetCollection(next);
    }
    await this.dependencies.tasks.save(next);
    return next;
  }

  private async finishTargetCollection(
    task: CollectionTask,
  ): Promise<CollectionTask> {
    const now = this.dependencies.clock().toISOString();
    const domain = targetDomain(task);
    const candidates = (await this.dependencies.library.list(task.projectId))
      .filter((row) => (
        row.collectionTaskId === task.id
        && row.targetDomain === domain
        && row.state === 'awaiting_probe'
      ));
    const updates = prepareInitialProbeRecords(candidates, now);
    if (updates.length > 0) await this.dependencies.library.upsert(updates);
    const next: CollectionTask = {
      ...task,
      status: 'probing',
      resumeStatus: '',
      updatedAt: now,
    };
    await this.dependencies.tasks.save(next);
    return next;
  }

  private async probeBatch(task: CollectionTask): Promise<CollectionTask> {
    const domain = targetDomain(task);
    const currentRecords = await this.dependencies.library.list(task.projectId);
    const reconciledTask = reconcileProbeCounts(task, currentRecords);
    const now = this.dependencies.clock();
    const taskRecords = currentRecords.filter((record) => (
      record.collectionTaskId === task.id
    ));
    const currentTargetRecords = taskRecords.filter((record) => (
      record.targetDomain === domain
    ));
    const plan = buildProbeBatchPlan(
      taskRecords,
      currentTargetRecords,
      now.toISOString(),
    );
    if (plan.updates.length > 0) {
      await this.dependencies.library.upsert(plan.updates);
    }

    for (const record of plan.candidates) {
      const update = await this.probeRecord(record, now);
      await this.dependencies.library.upsert([update]);
      if (update.state === 'eligible') {
        const refreshed = await this.dependencies.library.list(task.projectId);
        const dedupeUpdates = dedupeAfterEligible(
          refreshed.filter((candidate) => (
            candidate.collectionTaskId === task.id
            && candidate.targetDomain === domain
          )),
          update,
          now.toISOString(),
        );
        if (dedupeUpdates.length > 0) {
          await this.dependencies.library.upsert(dedupeUpdates);
        }
      }
    }

    const refreshedRecords = await this.dependencies.library.list(
      task.projectId,
    );
    const next: CollectionTask = {
      ...reconcileProbeCounts(reconciledTask, refreshedRecords),
      updatedAt: now.toISOString(),
    };
    const hasRemaining = refreshedRecords.some((record) => (
      record.collectionTaskId === task.id
      && record.targetDomain === domain
      && record.state === 'awaiting_probe'
    ));
    if (hasRemaining) {
      await this.dependencies.tasks.save(next);
      return next;
    }
    return this.advanceTarget(next);
  }

  private async probeRecord(
    record: BacklinkLibraryRecord,
    now: Date,
  ): Promise<BacklinkLibraryRecord> {
    const nowIso = now.toISOString();
    try {
      const analysis = await this.dependencies.candidate.probe(
        record.sourceUrl,
        {
          allowBodyLinkFallback:
            this.dependencies.project.legacyAllowBodyLinkFallback,
          requireRecentComment: true,
          maxCommentAgeYears: 2,
          now: nowIso,
        },
      );
      const eligible = analysis.publishable && Boolean(analysis.form);
      return {
        ...record,
        state: eligible ? 'eligible' : 'ineligible',
        filterReason: eligible ? '' : (analysis.skipReason || 'page_error'),
        pageTitle: analysis.title,
        commentAdapter: analysis.form?.adapter ?? '',
        latestCommentAt: analysis.latestCommentAt,
        linkPlacement: eligible ? analysis.linkPlacement : '',
        probedAt: nowIso,
        updatedAt: nowIso,
      };
    } catch (error) {
      if (
        error instanceof Error
        && error.message === 'candidate_permission_missing'
      ) {
        throw error;
      }
      return {
        ...record,
        state: 'ineligible',
        filterReason: 'page_error',
        probedAt: nowIso,
        updatedAt: nowIso,
      };
    }
  }

  private async advanceTarget(task: CollectionTask): Promise<CollectionTask> {
    const now = this.dependencies.clock().toISOString();
    const hasNextTarget = (
      task.currentTargetIndex + 1 < task.targetDomains.length
    );
    const next: CollectionTask = {
      ...task,
      currentTargetIndex: hasNextTarget
        ? task.currentTargetIndex + 1
        : task.currentTargetIndex,
      currentPage: hasNextTarget ? 1 : task.currentPage,
      consecutiveEmptyPages: 0,
      status: hasNextTarget ? 'collecting' : 'completed',
      resumeStatus: '',
      pauseReason: '',
      updatedAt: now,
    };
    await this.dependencies.tasks.save(next);
    return next;
  }
}

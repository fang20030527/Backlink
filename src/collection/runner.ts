import type { ProjectConfig } from '../core/models';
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
import { filterSemrushRow } from './semrush-filter';
import { parseSemrushResponse } from './semrush-response';
import { scoreArticleUrl, selectDomainWinners } from './url-ranking';

export interface CollectionRunnerDependencies {
  tasks: CollectionTaskStore;
  library: BacklinkLibraryStore;
  mirror: MirrorTabDriver;
  sessions: MirrorSessionStore;
  inbox: CollectionCaptureInbox;
  candidate: CandidateProbe;
  project: ProjectConfig;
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
        this.dependencies.project.extraSpamDomainTokens,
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
    const byUrl = new Map(candidates.map((row) => [row.sourceUrl, row]));
    const updates: BacklinkLibraryRecord[] = [];
    for (const ranked of selectDomainWinners(candidates)) {
      const winner = byUrl.get(ranked[1].winner.sourceUrl);
      if (!winner) continue;
      updates.push({
        ...winner,
        urlScore: ranked[1].winnerScore,
        updatedAt: now,
      });
      for (const loser of ranked[1].losers) {
        const record = byUrl.get(loser.row.sourceUrl);
        if (!record) continue;
        updates.push({
          ...record,
          urlScore: loser.score,
          state: 'filtered_out',
          filterReason: 'domain_deduplicated',
          dedupeWinnerId: winner.id,
          updatedAt: now,
        });
      }
    }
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
    const candidates = (await this.dependencies.library.list(task.projectId))
      .filter((row) => (
        row.collectionTaskId === task.id
        && row.targetDomain === domain
        && row.state === 'awaiting_probe'
      ));
    if (candidates.length === 0) return this.advanceTarget(task);

    const now = this.dependencies.clock();
    const updates: BacklinkLibraryRecord[] = [];
    let eligibleAdded = 0;
    for (const record of candidates.slice(0, 5)) {
      try {
        const analysis = await this.dependencies.candidate.probe(
          record.sourceUrl,
          {
            allowBodyLinkFallback: (
              this.dependencies.project.allowBodyLinkFallback
            ),
            requireRecentComment: true,
            maxCommentAgeYears: 2,
            now: now.toISOString(),
          },
        );
        const eligible = analysis.publishable && Boolean(analysis.form);
        if (eligible) eligibleAdded += 1;
        updates.push({
          ...record,
          state: eligible ? 'eligible' : 'ineligible',
          filterReason: eligible ? '' : (analysis.skipReason || 'page_error'),
          pageTitle: analysis.title,
          commentAdapter: analysis.form?.adapter ?? '',
          latestCommentAt: analysis.latestCommentAt,
          linkPlacement: eligible ? analysis.linkPlacement : '',
          probedAt: now.toISOString(),
          updatedAt: now.toISOString(),
        });
      } catch {
        updates.push({
          ...record,
          state: 'ineligible',
          filterReason: 'page_error',
          probedAt: now.toISOString(),
          updatedAt: now.toISOString(),
        });
      }
    }
    await this.dependencies.library.upsert(updates);
    const next: CollectionTask = {
      ...task,
      eligibleCount: task.eligibleCount + eligibleAdded,
      filteredCount: task.filteredCount + updates.length - eligibleAdded,
      updatedAt: now.toISOString(),
    };
    if (candidates.length > updates.length) {
      await this.dependencies.tasks.save(next);
      return next;
    }
    return this.advanceTarget(next);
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

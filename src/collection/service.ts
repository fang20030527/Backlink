import type { MirrorCaptureEnvelope } from '../capture/contracts';
import type {
  WorkflowStoreProvider,
  WorkflowStores,
} from '../storage/contracts';
import type {
  MirrorSessionStore,
} from '../platform/mirror-session-store';
import type { SettingsStore } from '../platform/settings';
import { CollectionCaptureInbox } from './capture-inbox';
import type {
  CandidateProbe,
  MirrorCaptureSender,
  MirrorTabDriver,
} from './contracts';
import type {
  BacklinkLibraryRecord,
  CollectionTask,
  CollectionTaskStatus,
} from './models';
import { EXTENSION_BUILD_ID } from '../core/build';
import { CollectionRunner } from './runner';
import { SemrushSchemaError } from './semrush-response';
import { normalizeTargetDomains } from './target-domains';
import { assertCollectionTransition } from './transitions';

export interface CreateCollectionInput {
  projectId: string;
  targetDomains: string[];
  maxRows: number;
  maxPages: number;
}

export interface CollectionServiceOptions {
  stores: WorkflowStoreProvider;
  settings: SettingsStore;
  mirror: MirrorTabDriver;
  sessions: MirrorSessionStore;
  candidate: CandidateProbe;
  diagnostics: {
    add(
      level: 'info' | 'warning' | 'error',
      code: string,
      details: Record<string, unknown>,
    ): Promise<void>;
  };
  idFactory?: () => string;
  clock?: () => Date;
  captureTimeoutMs?: number;
}

const ACTIVE_STATUSES: readonly CollectionTaskStatus[] = [
  'collecting',
  'probing',
];

function collectionAttentionReason(error: unknown): string {
  if (error instanceof SemrushSchemaError) return 'schema_changed';
  const message = error instanceof Error
    ? error.message
    : String(error || 'collection_failed');
  if (
    /no tab with id|invalid tab id|tab (?:was )?closed|mirror_tab_closed/i
      .test(message)
  ) {
    return 'mirror_tab_closed';
  }
  return message;
}

export class CollectionService {
  private readonly inbox = new CollectionCaptureInbox();
  private readonly idFactory: () => string;
  private readonly clock: () => Date;
  private readonly captureTimeoutMs: number;
  private wakePromise: Promise<void> | null = null;

  constructor(private readonly options: CollectionServiceOptions) {
    this.idFactory = options.idFactory ?? (() => crypto.randomUUID());
    this.clock = options.clock ?? (() => new Date());
    this.captureTimeoutMs = options.captureTimeoutMs ?? 30_000;
  }

  async create(input: CreateCollectionInput): Promise<CollectionTask> {
    const project = await this.options.settings.getProject(input.projectId);
    if (!project) throw new Error(`Project not found: ${input.projectId}`);
    const targetDomains = normalizeTargetDomains(
      input.targetDomains.join('\n'),
    );
    if (!Number.isInteger(input.maxRows) || input.maxRows <= 0) {
      throw new Error('最大采集条数必须是正整数');
    }
    if (!Number.isInteger(input.maxPages) || input.maxPages <= 0) {
      throw new Error('最大采集页数必须是正整数');
    }
    const now = this.clock().toISOString();
    const task: CollectionTask = {
      id: this.idFactory(),
      buildId: EXTENSION_BUILD_ID,
      projectId: input.projectId,
      provider: 'semrush',
      targetDomains,
      currentTargetIndex: 0,
      currentPage: 1,
      workOrigin: '',
      maxRows: input.maxRows,
      maxPages: input.maxPages,
      status: 'draft',
      resumeStatus: '',
      pauseReason: '',
      capturedCount: 0,
      storedCount: 0,
      filteredCount: 0,
      eligibleCount: 0,
      consecutiveEmptyPages: 0,
      createdAt: now,
      updatedAt: now,
    };
    const { stores } = await this.resolveStores();
    await stores.collectionTasks.save(task);
    return task;
  }

  async get(taskId: string): Promise<CollectionTask> {
    const { stores } = await this.resolveStores();
    const task = await stores.collectionTasks.get(taskId);
    if (!task) throw new Error(`Collection task not found: ${taskId}`);
    return task;
  }

  async list(projectId?: string): Promise<CollectionTask[]> {
    const { stores } = await this.resolveStores();
    return stores.collectionTasks.list(projectId);
  }

  async delete(taskId: string): Promise<void> {
    const { stores } = await this.resolveStores();
    const task = await this.requiredTask(stores, taskId);
    if (ACTIVE_STATUSES.includes(task.status)) {
      throw new Error('采集任务正在运行，请先停止后再删除');
    }
    await stores.collectionTasks.remove(taskId);
  }

  async libraryRecords(projectId?: string): Promise<BacklinkLibraryRecord[]> {
    const { stores } = await this.resolveStores();
    return stores.library.list(projectId);
  }

  async probeItems(taskId: string): Promise<Array<{ sourceUrl: string }>> {
    const { stores } = await this.resolveStores();
    const task = await this.requiredTask(stores, taskId);
    return (await stores.library.list(task.projectId))
      .filter((record) => (
        record.collectionTaskId === taskId
        && record.state === 'awaiting_probe'
      ))
      .map(({ sourceUrl }) => ({ sourceUrl }));
  }

  async libraryRecordsByIds(
    ids: string[],
  ): Promise<BacklinkLibraryRecord[]> {
    const { stores } = await this.resolveStores();
    const rows = await Promise.all(
      [...new Set(ids)].map((id) => stores.library.get(id)),
    );
    return rows.filter(
      (row): row is BacklinkLibraryRecord => row !== null,
    );
  }

  async reprobeLibraryRecords(ids: string[]): Promise<number> {
    const { stores } = await this.resolveStores();
    const uniqueIds = [...new Set(ids)];
    const records = await Promise.all(
      uniqueIds.map((id) => stores.library.get(id)),
    );
    if (records.some((record) => !record)) {
      throw new Error('找不到所选外链记录');
    }
    const selected = records as BacklinkLibraryRecord[];
    const now = this.clock();
    const updates: BacklinkLibraryRecord[] = [];
    for (const record of selected) {
      const project = await this.options.settings.getProject(record.projectId);
      if (!project) throw new Error(`Project not found: ${record.projectId}`);
      try {
        const analysis = await this.options.candidate.probe(record.sourceUrl, {
          allowBodyLinkFallback: project.legacyAllowBodyLinkFallback,
          requireRecentComment: true,
          maxCommentAgeYears: 2,
          now: now.toISOString(),
        });
        const eligible = analysis.publishable && Boolean(analysis.form);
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
      } catch (error) {
        if (
          error instanceof Error
          && error.message === 'candidate_permission_missing'
        ) {
          throw error;
        }
        updates.push({
          ...record,
          state: 'ineligible',
          filterReason: 'page_error',
          probedAt: now.toISOString(),
          updatedAt: now.toISOString(),
        });
      }
    }
    if (updates.length > 0) await stores.library.upsert(updates);
    return updates.length;
  }

  async start(taskId: string, tabId: number): Promise<void> {
    const context = await this.resolveStores();
    const task = await this.requiredTask(context.stores, taskId);
    await this.assertNoOtherActive(context.stores, taskId);
    if (!['draft', 'paused', 'needs_attention'].includes(task.status)) {
      throw new Error(`采集任务当前不可启动：${task.status}`);
    }
    const selected = await this.options.mirror.select(tabId);
    const targetStatus = task.resumeStatus || 'collecting';
    assertCollectionTransition(
      task.status,
      targetStatus as CollectionTaskStatus,
    );
    const sessionId = this.idFactory();
    await this.options.mirror.startCapture({
      tabId,
      taskId,
      sessionId,
      origin: selected.origin,
      maxBytes: 5_000_000,
    });
    await context.stores.collectionTasks.save({
      ...task,
      workOrigin: selected.origin,
      status: targetStatus as 'collecting' | 'probing',
      resumeStatus: '',
      pauseReason: '',
      updatedAt: this.clock().toISOString(),
    });
    await this.options.settings.saveAppSettings({
      collectionRunning: true,
    });
  }

  async pause(taskId: string): Promise<void> {
    const { stores } = await this.resolveStores();
    const task = await this.requiredTask(stores, taskId);
    if (!ACTIVE_STATUSES.includes(task.status)) return;
    assertCollectionTransition(task.status, 'paused');
    await stores.collectionTasks.save({
      ...task,
      status: 'paused',
      resumeStatus: task.status as 'collecting' | 'probing',
      pauseReason: 'user_paused',
      updatedAt: this.clock().toISOString(),
    });
    await this.options.settings.saveAppSettings({
      collectionRunning: false,
    });
  }

  async resume(taskId: string, tabId?: number): Promise<void> {
    const session = await this.options.sessions.get();
    const resolvedTabId = tabId ?? (
      session?.taskId === taskId ? session.workTabId : undefined
    );
    if (resolvedTabId === undefined) {
      throw new Error('请重新选择 Semrush 镜像标签页');
    }
    await this.start(taskId, resolvedTabId);
  }

  async stop(taskId: string): Promise<void> {
    const { stores } = await this.resolveStores();
    const task = await this.requiredTask(stores, taskId);
    if (['completed', 'stopped', 'failed'].includes(task.status)) return;
    assertCollectionTransition(task.status, 'stopped');
    await stores.collectionTasks.save({
      ...task,
      status: 'stopped',
      resumeStatus: '',
      pauseReason: 'user_stopped',
      updatedAt: this.clock().toISOString(),
    });
    await this.options.settings.saveAppSettings({
      collectionRunning: false,
    });
  }

  wake(): Promise<void> {
    if (this.wakePromise) return this.wakePromise;
    this.wakePromise = this.runWake().finally(() => {
      this.wakePromise = null;
    });
    return this.wakePromise;
  }

  async acceptCapture(
    message: MirrorCaptureEnvelope,
    sender: MirrorCaptureSender,
  ): Promise<boolean> {
    if (!await this.options.mirror.validateCapture(message, sender)) {
      return false;
    }
    const { stores } = await this.resolveStores();
    const task = await stores.collectionTasks.get(message.taskId);
    if (!task || task.status !== 'collecting') return false;
    const session = await this.options.sessions.get();
    if (!session || session.sessionId !== message.sessionId) return false;
    return this.inbox.resolve(message.sessionId, message.json);
  }

  private async runWake(): Promise<void> {
    const app = await this.options.settings.getAppSettings();
    if (!app.collectionRunning) return;
    const { stores } = await this.resolveStores();
    const active = (await stores.collectionTasks.list())
      .find((task) => ACTIVE_STATUSES.includes(task.status));
    if (!active) {
      await this.options.settings.saveAppSettings({
        collectionRunning: false,
      });
      return;
    }
    const project = await this.options.settings.getProject(active.projectId);
    if (!project) {
      await this.failTask(stores, active, 'project_missing');
      return;
    }
    try {
      const runner = new CollectionRunner({
        tasks: stores.collectionTasks,
        library: stores.library,
        mirror: this.options.mirror,
        sessions: this.options.sessions,
        inbox: this.inbox,
        candidate: this.options.candidate,
        project,
        clock: this.clock,
        captureTimeoutMs: this.captureTimeoutMs,
      });
      const next = await runner.run(active);
      if (['completed', 'stopped', 'failed'].includes(next.status)) {
        await this.options.settings.saveAppSettings({
          collectionRunning: false,
        });
      }
    } catch (error) {
      const reason = collectionAttentionReason(error);
      if (error instanceof SemrushSchemaError) {
        await this.options.diagnostics.add(
          'warning',
          'semrush_schema_changed',
          {
            taskId: active.id,
            fieldShape: error.shape,
          },
        );
      }
      await this.needsAttention(stores, active, reason);
    }
  }

  private async needsAttention(
    stores: WorkflowStores,
    task: CollectionTask,
    reason: string,
  ): Promise<void> {
    await stores.collectionTasks.save({
      ...task,
      status: 'needs_attention',
      resumeStatus: task.status as 'collecting' | 'probing',
      pauseReason: reason,
      updatedAt: this.clock().toISOString(),
    });
    await this.options.settings.saveAppSettings({
      collectionRunning: false,
    });
  }

  private async failTask(
    stores: WorkflowStores,
    task: CollectionTask,
    reason: string,
  ): Promise<void> {
    await stores.collectionTasks.save({
      ...task,
      status: 'failed',
      resumeStatus: '',
      pauseReason: reason,
      updatedAt: this.clock().toISOString(),
    });
    await this.options.settings.saveAppSettings({
      collectionRunning: false,
    });
  }

  private async assertNoOtherActive(
    stores: WorkflowStores,
    taskId: string,
  ): Promise<void> {
    const active = (await stores.collectionTasks.list()).find((task) => (
      task.id !== taskId && ACTIVE_STATUSES.includes(task.status)
    ));
    if (active) {
      throw new Error('已有采集任务正在运行，请先暂停或停止');
    }
  }

  private async requiredTask(
    stores: WorkflowStores,
    taskId: string,
  ): Promise<CollectionTask> {
    const task = await stores.collectionTasks.get(taskId);
    if (!task) throw new Error(`Collection task not found: ${taskId}`);
    return task;
  }

  private async resolveStores(): Promise<{
    key: string;
    stores: WorkflowStores;
  }> {
    const app = await this.options.settings.getAppSettings();
    return this.options.stores.forSettings(app);
  }
}

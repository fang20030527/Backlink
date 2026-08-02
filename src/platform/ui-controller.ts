import { EXTENSION_BUILD_ID } from '../core/build';
import type { BacklinkQueueRow, ProjectConfig } from '../core/models';
import type { LocalDatabase } from '../local/database';
import type { GoogleAuth } from './chrome';
import type { DiagnosticLog } from './diagnostics';
import type { SettingsStore } from './settings';
import type { AuditRecord, AuditStore } from '../workflow/audits';
import type { CandidateTabGateway } from './candidate-tab';
import type { WorkflowService } from './workflow-service';
import type { GoogleSheetsApi } from '../sheets/client';
import { ensureSchema } from '../sheets/schema';
import type {
  AuditItem,
  UiOverviewSnapshot,
  UiSnapshot,
} from '../ui/api';
import type {
  CollectionController,
  CreateCollectionRequest,
  LibraryPageQuery,
} from './collection-controller';
import type { PublishingController } from './publishing-controller';
import type { MirrorLocatorKind } from './mirror-locators';
import {
  pageRows,
  validatePageQuery,
  type PageQuery,
  type PagedResult,
} from '../ui/paging';

interface UiControllerOptions {
  auth: GoogleAuth;
  api: GoogleSheetsApi;
  settings: SettingsStore;
  audits: AuditStore;
  candidate: CandidateTabGateway;
  workflow: WorkflowService;
  diagnostics: DiagnosticLog;
  localDatabase: Pick<LocalDatabase, 'verify' | 'summary'>;
  collection?: CollectionController;
  publishing?: PublishingController;
}

export class UiController {
  constructor(private readonly options: UiControllerOptions) {}

  async dispatch(action: string, payload?: unknown): Promise<unknown> {
    switch (action) {
      case 'getOverview': return this.overview();
      case 'pausePublishing': return this.pause();
      case 'startPublishing': return this.resume();
      case 'createCollection': return this.requireCollection()
        .createCollection(payload as CreateCollectionRequest);
      case 'selectMirrorTab': return this.requireCollection()
        .selectMirrorTab(this.numberFrom(payload, 'tabId'));
      case 'startCollection': return this.requireCollection().startCollection(
        this.idFrom(payload, 'taskId'),
        this.numberFrom(payload, 'tabId'),
      );
      case 'pauseCollection': return this.requireCollection().pauseCollection(
        this.idFrom(payload, 'taskId'),
      );
      case 'resumeCollection': return this.requireCollection().resumeCollection(
        this.idFrom(payload, 'taskId'),
        this.optionalNumberFrom(payload, 'tabId'),
      );
      case 'stopCollection': return this.requireCollection().stopCollection(
        this.idFrom(payload, 'taskId'),
      );
      case 'deleteCollection': return this.requireCollection().deleteCollection(
        this.idFrom(payload, 'taskId'),
      );
      case 'getLibraryPage': {
        const query = payload as LibraryPageQuery;
        validatePageQuery(query);
        return this.requireCollection().libraryPage(
          await this.activeProjectId(),
          query,
        );
      }
      case 'getLibraryItems': return this.requireCollection()
        .libraryItems(this.idsFrom(payload));
      case 'getPublishingPage': {
        const query = validatePageQuery(payload as PageQuery);
        return this.requirePublishing().page(query);
      }
      case 'getAuditPage': {
        const query = validatePageQuery(payload as PageQuery);
        return this.auditPage(query);
      }
      case 'getAuditItem': return this.auditItem(this.idFrom(payload));
      case 'wakeCollection': return this.requireCollection().wakeCollection();
      case 'pickMirrorLocator': return this.requireCollection()
        .pickMirrorLocator(
          this.numberFrom(payload, 'tabId'),
          this.locatorKindFrom(payload),
        );
      case 'queueLibraryRecords': return this.requirePublishing()
        .queueLibraryRecords(this.idsFrom(payload));
      case 'reprobeLibraryRecords': return this.requireCollection()
        .reprobeLibraryRecords(this.idsFrom(payload));
      case 'resetMirrorProfile': return this.requireCollection()
        .resetMirrorProfile(this.stringFrom(payload, 'origin'));
      case 'openTask': return this.openTask(this.idFrom(payload));
      case 'fillAudit': return this.fillAudit(payload);
      case 'verifyAudit': return this.verifyAudit(this.idFrom(payload));
      case 'regenerateAudit': return this.regenerateAudit(this.idFrom(payload));
      case 'skipAudit': return this.skipAudit(this.idFrom(payload));
      case 'saveProject': return this.saveProject(payload as ProjectConfig);
      case 'selectProject': return this.selectProject(this.idFrom(payload));
      case 'saveSettings': return this.saveSettings(
        payload as UiSnapshot['settings'],
      );
      case 'connectGoogle': return this.connectGoogle();
      case 'exportDiagnostics': return JSON.stringify(
        await this.options.diagnostics.list(),
        null,
        2,
      );
      default: throw new Error(`Unknown UI action: ${action}`);
    }
  }

  async snapshot(): Promise<UiSnapshot> {
    const [app, projects, audits] = await Promise.all([
      this.options.settings.getAppSettings(),
      this.options.settings.getProjects(),
      this.options.audits.list(),
    ]);
    const activeProject = projects.find(({ id }) => id === app.activeProjectId)
      ?? projects[0];
    let rows: BacklinkQueueRow[] = [];
    let localData = {
      queue: 0,
      published: 0,
      domains: 0,
      collectionTasks: 0,
      library: 0,
    };
    let connectionError = '';
    const canReadQueue = activeProject && (
      app.storageMode === 'local'
      || (app.googleConnected && Boolean(app.spreadsheetId))
    );
    if (canReadQueue || app.storageMode === 'local') {
      try {
        if (canReadQueue) {
          rows = await this.options.workflow.queueRows();
        }
        if (app.storageMode === 'local') {
          localData = await this.options.localDatabase.summary();
        }
      } catch (reason) {
        connectionError = reason instanceof Error
          ? reason.message
          : '当前数据存储暂时无法读取';
      }
    }
    const current = rows.find(({ status }) => (
      status === 'claimed' || status === 'processing' || status === 'submitting'
    )) ?? null;
    const publishing = this.options.publishing
      ? await this.options.publishing.snapshot(app.publishingRunning, rows)
      : {
        running: app.publishingRunning,
        rows,
        currentTask: current
          ? { id: current.id, phase: '分析并生成评论', url: current.url }
          : null,
        metrics: {
          pending: rows.filter(({ status }) => status === 'pending').length,
          skipped: rows.filter(({ status }) => status === 'skipped').length,
          published: rows.filter(({ status }) => status === 'published').length,
          pendingModeration: rows.filter(({ status }) => (
            status === 'pending_moderation'
          )).length,
          unknown: rows.filter(({ status }) => (
            status === 'submission_unknown'
          )).length,
          linkRemoved: rows.filter(({ status }) => (
            status === 'comment_published_link_removed'
          )).length,
          failed: rows.filter(({ status }) => status === 'failed').length,
        },
      };
    let collection = {
      running: app.collectionRunning,
      tasks: [],
      selectedTab: null,
      locatorHealth: null,
    } as UiSnapshot['collection'];
    let library = {
      records: [],
      defaultState: 'eligible' as const,
    } as UiSnapshot['library'];
    if (this.options.collection) {
      try {
        [collection, library] = await Promise.all([
          this.options.collection.snapshot(
            activeProject?.id ?? '',
            app.collectionRunning,
          ),
          this.options.collection.librarySnapshot(activeProject?.id ?? ''),
        ]);
      } catch (reason) {
        connectionError ||= reason instanceof Error
          ? reason.message
          : '采集数据暂时无法读取';
      }
    }
    return {
      buildId: EXTENSION_BUILD_ID,
      running: publishing.running,
      activeProjectId: activeProject?.id ?? '',
      storageModeSupported: true,
      connectionError,
      metrics: publishing.metrics,
      currentTask: publishing.currentTask,
      localData,
      collection,
      library,
      publishing,
      audits: audits
        .filter((record) => record.projectId === activeProject?.id)
        .map((record) => ({
          id: record.id,
          url: record.url,
          domain: record.domain,
          language: record.language,
          adapter: record.adapter,
          title: record.title,
          comment: record.comment,
          checks: record.checks,
          filledAt: record.filledAt ?? '',
        })),
      projects,
      settings: {
        storageMode: app.storageMode,
        googleConnected: app.googleConnected,
        spreadsheetId: app.spreadsheetId,
        aiProvider: activeProject?.aiProvider ?? app.aiProvider,
        aiModel: activeProject?.model ?? app.aiModel,
        aiBaseUrl: activeProject?.apiBaseUrl ?? app.aiBaseUrl,
        aiApiKey: '',
        hasAiApiKey: Boolean(app.aiApiKey),
        maxRows: app.maxRows,
        maxPages: app.maxPages,
      },
    };
  }

  async overview(): Promise<UiOverviewSnapshot> {
    const [app, projects, audits] = await Promise.all([
      this.options.settings.getAppSettings(),
      this.options.settings.getProjects(),
      this.options.audits.list(),
    ]);
    const activeProject = projects.find(({ id }) => id === app.activeProjectId)
      ?? projects[0];
    let connectionError = '';
    let localData = {
      queue: 0,
      published: 0,
      domains: 0,
      collectionTasks: 0,
      library: 0,
    };
    if (app.storageMode === 'local') {
      try {
        localData = await this.options.localDatabase.summary();
      } catch (reason) {
        connectionError = reason instanceof Error
          ? reason.message
          : '当前数据存储暂时无法读取';
      }
    }
    let publishing: UiOverviewSnapshot['publishing'] = {
      running: app.publishingRunning,
      currentTask: null,
      metrics: {
        pending: 0,
        skipped: 0,
        published: 0,
        pendingModeration: 0,
        unknown: 0,
        linkRemoved: 0,
        failed: 0,
      },
      auditCount: audits.filter(
        ({ projectId }) => projectId === activeProject?.id,
      ).length,
    };
    try {
      const details = this.options.publishing
        ? await this.options.publishing.overview(app.publishingRunning)
        : await this.legacyPublishingOverview(app.publishingRunning);
      publishing = {
        ...details,
        auditCount: publishing.auditCount,
      };
    } catch (reason) {
      connectionError ||= reason instanceof Error
        ? reason.message
        : '发布数据暂时无法读取';
    }
    let collection = {
      running: app.collectionRunning,
      tasks: [],
      selectedTab: null,
      locatorHealth: null,
    } as UiOverviewSnapshot['collection'];
    if (this.options.collection) {
      try {
        collection = await this.options.collection.snapshot(
          activeProject?.id ?? '',
          app.collectionRunning,
        );
      } catch (reason) {
        connectionError ||= reason instanceof Error
          ? reason.message
          : '采集数据暂时无法读取';
      }
    }
    return {
      buildId: EXTENSION_BUILD_ID,
      activeProjectId: activeProject?.id ?? '',
      storageModeSupported: true,
      connectionError,
      localData,
      collection,
      publishing,
      projects,
      settings: {
        storageMode: app.storageMode,
        googleConnected: app.googleConnected,
        spreadsheetId: app.spreadsheetId,
        aiProvider: activeProject?.aiProvider ?? app.aiProvider,
        aiModel: activeProject?.model ?? app.aiModel,
        aiBaseUrl: activeProject?.apiBaseUrl ?? app.aiBaseUrl,
        aiApiKey: '',
        hasAiApiKey: Boolean(app.aiApiKey),
        maxRows: app.maxRows,
        maxPages: app.maxPages,
      },
    };
  }

  private async legacyPublishingOverview(
    running: boolean,
  ): Promise<Omit<UiOverviewSnapshot['publishing'], 'auditCount'>> {
    const rows = await this.options.workflow.queueRows();
    const current = rows.find(({ status }) => (
      status === 'claimed' || status === 'processing' || status === 'submitting'
    )) ?? null;
    return {
      running,
      currentTask: current
        ? { id: current.id, phase: '分析并生成评论', url: current.url }
        : null,
      metrics: {
        pending: rows.filter(({ status }) => status === 'pending').length,
        skipped: rows.filter(({ status }) => status === 'skipped').length,
        published: rows.filter(({ status }) => status === 'published').length,
        pendingModeration: rows.filter(({ status }) => (
          status === 'pending_moderation'
        )).length,
        unknown: rows.filter(({ status }) => (
          status === 'submission_unknown'
        )).length,
        linkRemoved: rows.filter(({ status }) => (
          status === 'comment_published_link_removed'
        )).length,
        failed: rows.filter(({ status }) => status === 'failed').length,
      },
    };
  }

  private async pause(): Promise<void> {
    if (this.options.publishing) return this.options.publishing.pause();
    await this.options.settings.saveAppSettings({ publishingRunning: false });
  }

  private async resume(): Promise<void> {
    if (this.options.publishing) return this.options.publishing.start();
    const app = await this.options.settings.getAppSettings();
    if (app.storageMode === 'google') {
      if (!app.googleConnected || !app.spreadsheetId) {
        throw new Error('请先连接 Google 并设置 Spreadsheet ID');
      }
    } else {
      await this.options.localDatabase.verify();
    }
    if (!app.activeProjectId) throw new Error('请先创建并选择项目');
    if (!app.aiApiKey) throw new Error('请先保存 AI API Key');
    await this.options.settings.saveAppSettings({ publishingRunning: true });
    void this.options.workflow.wake();
  }

  private async openTask(id: string): Promise<void> {
    const audit = await this.options.audits.get(id);
    const row = audit
      ? null
      : (await this.options.workflow.queueRows()).find((item) => item.id === id);
    const url = audit?.url ?? row?.url;
    if (!url) throw new Error(`Task not found: ${id}`);
    await this.options.candidate.open(url);
  }

  private async fillAudit(payload: unknown): Promise<void> {
    const input = payload as { id?: unknown; comment?: unknown };
    if (typeof input.id !== 'string' || typeof input.comment !== 'string') {
      throw new Error('Invalid audit fill request');
    }
    const [record, project] = await Promise.all([
      this.options.audits.get(input.id),
      this.projectForAudit(input.id),
    ]);
    if (!record) throw new Error(`Audit not found: ${input.id}`);
    const submissionBaseline = await this.options.candidate.focusAndFill(
      record.url,
      record.form,
      {
        author: project.authorName,
        email: project.authorEmail,
        website: project.siteUrl,
        comment: input.comment,
      },
    );
    await this.options.audits.save({
      ...record,
      comment: input.comment,
      submissionBaseline,
      filledAt: new Date().toISOString(),
    });
  }


  private async verifyAudit(id: string): Promise<void> {
    const record = await this.options.audits.get(id);
    if (!record) throw new Error(`Audit not found: ${id}`);
    await this.options.workflow.verifyFilled(record);
  }

  private async regenerateAudit(id: string): Promise<void> {
    const record = await this.options.audits.get(id);
    if (!record) throw new Error(`Audit not found: ${id}`);
    await this.options.workflow.regenerate(record);
  }

  private async skipAudit(id: string): Promise<void> {
    const row = (await this.options.workflow.queueRows())
      .find((item) => item.id === id);
    if (row?.status === 'filled') {
      await this.options.workflow.skipFilled(id);
    }
    await this.options.audits.remove(id);
  }

  private async saveProject(project: ProjectConfig): Promise<void> {
    await this.options.settings.saveProject(project);
    await this.options.settings.saveAppSettings({ activeProjectId: project.id });
  }

  private async selectProject(id: string): Promise<void> {
    if (!await this.options.settings.getProject(id)) {
      throw new Error(`Project not found: ${id}`);
    }
    await this.options.settings.saveAppSettings({ activeProjectId: id });
  }

  private async saveSettings(
    settings: UiSnapshot['settings'],
  ): Promise<void> {
    const app = await this.options.settings.getAppSettings();
    const project = app.activeProjectId
      ? await this.options.settings.getProject(app.activeProjectId)
      : undefined;
    if (project) {
      await this.options.settings.saveProject({
        ...project,
        aiProvider: settings.aiProvider,
        model: settings.aiModel,
        apiBaseUrl: settings.aiBaseUrl,
      });
    }
    const saved = await this.options.settings.saveAppSettings({
      storageMode: settings.storageMode,
      spreadsheetId: settings.spreadsheetId.trim(),
      aiProvider: settings.aiProvider,
      aiModel: settings.aiModel,
      aiBaseUrl: settings.aiBaseUrl,
      aiApiKey: settings.aiApiKey,
      maxRows: settings.maxRows,
      maxPages: settings.maxPages,
    });
    if (
      saved.storageMode === 'google'
      && saved.googleConnected
      && saved.spreadsheetId
    ) {
      await ensureSchema(this.options.api, saved.spreadsheetId);
    }
  }

  private async connectGoogle(): Promise<void> {
    await this.options.auth.getToken(true);
    const app = await this.options.settings.getAppSettings();
    if (app.spreadsheetId) {
      await ensureSchema(this.options.api, app.spreadsheetId);
    }
    await this.options.settings.saveAppSettings({ googleConnected: true });
  }

  private idFrom(payload: unknown, key = 'id'): string {
    const id = (payload as Record<string, unknown> | undefined)?.[key];
    if (typeof id !== 'string' || !id) throw new Error('Task ID is required');
    return id;
  }

  private numberFrom(payload: unknown, key: string): number {
    const value = (payload as Record<string, unknown> | undefined)?.[key];
    if (!Number.isInteger(value)) throw new Error(`${key} must be an integer`);
    return value as number;
  }

  private stringFrom(payload: unknown, key: string): string {
    const value = (payload as Record<string, unknown> | undefined)?.[key];
    if (typeof value !== 'string' || !value) {
      throw new Error(`${key} must be a nonempty string`);
    }
    return value;
  }

  private optionalNumberFrom(
    payload: unknown,
    key: string,
  ): number | undefined {
    const value = (payload as Record<string, unknown> | undefined)?.[key];
    return value === undefined ? undefined : this.numberFrom(payload, key);
  }

  private idsFrom(payload: unknown): string[] {
    const ids = (payload as { ids?: unknown } | undefined)?.ids;
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
      throw new Error('Invalid library record selection');
    }
    return ids;
  }

  private locatorKindFrom(payload: unknown): MirrorLocatorKind {
    const kind = (
      payload as { kind?: unknown } | undefined
    )?.kind;
    if (kind !== 'search' && kind !== 'submit' && kind !== 'next') {
      throw new Error('Invalid mirror locator kind');
    }
    return kind;
  }

  private requireCollection(): CollectionController {
    if (!this.options.collection) {
      throw new Error('Collection controller is unavailable');
    }
    return this.options.collection;
  }

  private requirePublishing(): PublishingController {
    if (!this.options.publishing) {
      throw new Error('Publishing controller is unavailable');
    }
    return this.options.publishing;
  }

  private async activeProjectId(): Promise<string> {
    const [app, projects] = await Promise.all([
      this.options.settings.getAppSettings(),
      this.options.settings.getProjects(),
    ]);
    return projects.find(({ id }) => id === app.activeProjectId)?.id
      ?? projects[0]?.id
      ?? '';
  }

  private async auditPage(
    query: PageQuery,
  ): Promise<PagedResult<AuditItem>> {
    const activeProjectId = await this.activeProjectId();
    const records = (await this.options.audits.list())
      .filter(({ projectId }) => projectId === activeProjectId)
      .map((record) => this.auditItemFrom(record));
    return pageRows(records, query);
  }

  private async auditItem(id: string): Promise<AuditItem> {
    const record = await this.options.audits.get(id);
    if (!record) throw new Error(`Audit not found: ${id}`);
    return this.auditItemFrom(record);
  }

  private auditItemFrom(record: AuditRecord): AuditItem {
    return {
      id: record.id,
      url: record.url,
      domain: record.domain,
      language: record.language,
      adapter: record.adapter,
      title: record.title,
      comment: record.comment,
      checks: record.checks,
      filledAt: record.filledAt ?? '',
    };
  }

  private async projectForAudit(id: string): Promise<ProjectConfig> {
    const record = await this.options.audits.get(id);
    if (!record) throw new Error(`Audit not found: ${id}`);
    const project = await this.options.settings.getProject(record.projectId);
    if (!project) throw new Error(`Project not found: ${record.projectId}`);
    return project;
  }
}

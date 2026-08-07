import { EXTENSION_BUILD_ID } from '../core/build';
import type { BacklinkQueueRow } from '../core/models';
import type { LocalDatabase } from '../local/database';
import {
  isCompleteProjectProfile,
  profileDigest,
  type ProjectProfileInput,
  type ProjectRecord,
} from '../projects/profile';
import type { GoogleSheetsApi } from '../sheets/client';
import { ensureSchema } from '../sheets/schema';
import type {
  AuditItem,
  ProjectProfileItem,
  UiOverviewSnapshot,
  UiSettingsSnapshot,
} from '../ui/api';
import {
  pageRows,
  validatePageQuery,
  type PageQuery,
  type PagedResult,
} from '../ui/paging';
import type { AuditRecord, AuditStore } from '../workflow/audits';
import type { CandidateTabGateway } from './candidate-tab';
import type {
  CollectionController,
  CreateCollectionRequest,
  LibraryPageQuery,
} from './collection-controller';
import type { DiagnosticLog } from './diagnostics';
import type { GoogleAuth } from './chrome';
import type { MirrorLocatorKind } from './mirror-locators';
import type { PublishingController } from './publishing-controller';
import type {
  PublishingWorkbenchController,
} from './publishing-workbench-controller';
import type { SettingsStore } from './settings';
import type { WorkflowService } from './workflow-service';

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
  publishingWorkbench?: PublishingWorkbenchController;
}

export class UiController {
  constructor(private readonly options: UiControllerOptions) {}

  async dispatch(action: string, payload?: unknown): Promise<unknown> {
    switch (action) {
      case 'getOverview': return this.overview();
      case 'getPublishingWorkbench': return this.requirePublishingWorkbench()
        .snapshot();
      case 'getNextPublishingQueueTarget': return this
        .requirePublishingWorkbench().nextQueueTarget();
      case 'prepareNextPublishingQueue': return this
        .requirePublishingWorkbench().prepareNextQueue();
      case 'clearCurrentPublishingTabs': return this
        .requirePublishingWorkbench().clearCurrentTabs();
      case 'extractCurrentPublishingTab': return this
        .requirePublishingWorkbench()
        .extractCurrentTab(this.numberFrom(payload, 'tabId'));
      case 'savePublishingDraft': return this.requirePublishingWorkbench()
        .saveDraft(this.publishingDraftFrom(payload));
      case 'generatePublishingComment': return this
        .requirePublishingWorkbench().generate(
          this.idFrom(payload, 'sessionId'),
        );
      case 'fillPublishingSession': return this.requirePublishingWorkbench()
        .fill(this.publishingFillFrom(payload));
      case 'skipPublishingSession': return this.requirePublishingWorkbench()
        .skip(this.idFrom(payload, 'sessionId'));
      case 'activatePublishingSession': return this
        .requirePublishingWorkbench().activate(
          this.idFrom(payload, 'sessionId'),
        );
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
      case 'getCollectionProbeItems': return this.requireCollection()
        .probeItems(this.idFrom(payload, 'taskId'));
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
      case 'pickMirrorLocator': return this.requireCollection().pickMirrorLocator(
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
      case 'saveProject': return this.saveProject(payload as ProjectProfileInput);
      case 'deleteProject': return this.deleteProject(this.idFrom(payload));
      case 'selectProject': return this.selectProject(this.idFrom(payload));
      case 'saveSettings': return this.saveSettings(payload as UiSettingsSnapshot);
      case 'connectGoogle': return this.connectGoogle();
      case 'exportDiagnostics': return JSON.stringify(
        await this.options.diagnostics.list(),
        null,
        2,
      );
      default: throw new Error(`Unknown UI action: ${action}`);
    }
  }

  async overview(): Promise<UiOverviewSnapshot> {
    const [app, projectRecords, audits] = await Promise.all([
      this.options.settings.getAppSettings(),
      this.options.settings.getProjectRecords(),
      this.options.audits.list(),
    ]);
    const activeProject = projectRecords.find(({ profile }) => (
      profile.id === app.activeProjectId
    )) ?? projectRecords[0];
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
      metrics: this.emptyMetrics(),
      auditCount: audits.filter(({ projectId }) => (
        projectId === activeProject?.profile.id
      )).length,
    };
    try {
      const details = this.options.publishing
        ? await this.options.publishing.overview(app.publishingRunning)
        : await this.legacyPublishingOverview(app.publishingRunning);
      publishing = { ...details, auditCount: publishing.auditCount };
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
          activeProject?.profile.id ?? '',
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
      activeProjectId: activeProject?.profile.id ?? '',
      storageModeSupported: true,
      ...(connectionError ? { connectionError } : {}),
      localData,
      collection,
      publishing,
      projects: projectRecords.map((record) => this.projectItem(record)),
      settings: {
        storageMode: app.storageMode,
        googleConnected: app.googleConnected,
        spreadsheetId: app.spreadsheetId,
        aiProvider: app.aiProvider,
        aiModel: app.aiModel,
        aiBaseUrl: app.aiBaseUrl,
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
        ? { id: current.id, phase: '分析并生成待审核评论', url: current.url }
        : null,
      metrics: this.metrics(rows),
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
    const project = await this.options.settings.getProjectRecord(app.activeProjectId);
    if (!isCompleteProjectProfile(project)) throw new Error('project_incomplete');
    if (!app.aiApiKey) throw new Error('ai_not_configured');
    await this.options.settings.saveAppSettings({ publishingRunning: true });
    void this.options.workflow.wake();
  }

  private async openTask(id: string): Promise<void> {
    const audit = await this.options.audits.get(id);
    if (audit) {
      if (audit.schemaVersion === 2) {
        await this.options.candidate.openBound(audit.tabId, audit.finalUrl);
      } else {
        await this.options.candidate.openUrl(audit.finalUrl);
      }
      return;
    }
    const row = (await this.options.workflow.queueRows())
      .find((item) => item.id === id);
    if (!row) throw new Error(`Task not found: ${id}`);
    await this.options.candidate.openUrl(row.url);
  }

  private async fillAudit(payload: unknown): Promise<void> {
    const input = payload as { id?: unknown; commentBody?: unknown };
    if (typeof input.id !== 'string' || typeof input.commentBody !== 'string') {
      throw new Error('Invalid audit fill request');
    }
    const record = await this.options.audits.get(input.id);
    if (!record) throw new Error(`Audit not found: ${input.id}`);
    await this.options.workflow.fill(record, input.commentBody);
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
    const record = await this.options.audits.get(id);
    if (!record) throw new Error(`Audit not found: ${id}`);
    await this.options.workflow.skip(record);
  }

  private async saveProject(project: ProjectProfileInput): Promise<void> {
    const saved = await this.options.settings.saveProject(project);
    await this.options.settings.saveAppSettings({ activeProjectId: saved.id });
  }

  private async deleteProject(id: string): Promise<void> {
    const app = await this.options.settings.getAppSettings();
    const remaining = await this.options.settings.deleteProject(id);
    const activeProjectId = remaining.some(({ profile }) => (
      profile.id === app.activeProjectId
    ))
      ? app.activeProjectId
      : remaining[0]?.profile.id ?? '';
    await this.options.settings.saveAppSettings({ activeProjectId });
  }

  private async selectProject(id: string): Promise<void> {
    if (!await this.options.settings.getProjectRecord(id)) {
      throw new Error(`Project not found: ${id}`);
    }
    await this.options.settings.saveAppSettings({ activeProjectId: id });
  }

  private async saveSettings(settings: UiSettingsSnapshot): Promise<void> {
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
    if (app.spreadsheetId) await ensureSchema(this.options.api, app.spreadsheetId);
    await this.options.settings.saveAppSettings({ googleConnected: true });
  }

  private async auditPage(query: PageQuery): Promise<PagedResult<AuditItem>> {
    const activeProjectId = await this.activeProjectId();
    const records = (await this.options.audits.list())
      .filter(({ projectId }) => projectId === activeProjectId);
    const items = await Promise.all(records.map((record) => (
      this.auditItemFrom(record)
    )));
    return pageRows(items, query);
  }

  private async auditItem(id: string): Promise<AuditItem> {
    const record = await this.options.audits.get(id);
    if (!record) throw new Error(`Audit not found: ${id}`);
    return this.auditItemFrom(record);
  }

  private async auditItemFrom(record: AuditRecord): Promise<AuditItem> {
    const project = await this.options.settings.getProjectRecord(record.projectId);
    let requiresRegeneration = record.schemaVersion === 1;
    let recoveryMessage = requiresRegeneration
      ? '旧审核记录，需要重新生成后才能安全填入'
      : '';
    if (record.schemaVersion === 2) {
      if (!isCompleteProjectProfile(project)) {
        requiresRegeneration = true;
        recoveryMessage = '项目资料不完整，请补齐五项后重新生成';
      } else if (
        project.profile.profileRevision !== record.profileRevision
        || await profileDigest(project.profile) !== record.profileDigest
      ) {
        requiresRegeneration = true;
        recoveryMessage = '项目资料已变化，请重新生成后再填入';
      }
    }
    return {
      id: record.id,
      schemaVersion: record.schemaVersion,
      projectId: record.projectId,
      requestedUrl: record.requestedUrl,
      finalUrl: record.finalUrl,
      origin: record.origin,
      domain: new URL(record.finalUrl).hostname,
      language: record.language,
      adapter: record.schemaVersion === 2
        ? record.form.adapter
        : record.adapter,
      articleTitle: record.articleTitle,
      excerpt: record.excerpt,
      commentBody: record.commentBody,
      qualityCodes: record.qualityCodes,
      linkPlacement: record.schemaVersion === 2 ? record.linkPlacement : '',
      filledAt: record.schemaVersion === 2
        ? record.fillReceipt?.filledAt ?? ''
        : record.filledAt,
      requiresRegeneration,
      recoveryMessage,
      profile: project ? this.projectItem(project) : null,
    };
  }

  private projectItem(record: ProjectRecord): ProjectProfileItem {
    const { profile } = record;
    return {
      id: profile.id,
      title: profile.title,
      url: profile.url,
      description: profile.description,
      anchorText: profile.anchorText,
      email: profile.email,
      profileRevision: profile.profileRevision,
      needsAnchor: profile.needsAnchor,
      valid: record.valid,
      error: record.error,
    };
  }

  private async activeProjectId(): Promise<string> {
    const [app, projects] = await Promise.all([
      this.options.settings.getAppSettings(),
      this.options.settings.getProjectRecords(),
    ]);
    return projects.find(({ profile }) => (
      profile.id === app.activeProjectId
    ))?.profile.id ?? projects[0]?.profile.id ?? '';
  }

  private metrics(rows: BacklinkQueueRow[]) {
    return {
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
    };
  }

  private emptyMetrics() {
    return {
      pending: 0,
      skipped: 0,
      published: 0,
      pendingModeration: 0,
      unknown: 0,
      linkRemoved: 0,
      failed: 0,
    };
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

  private optionalNumberFrom(payload: unknown, key: string): number | undefined {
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
    const kind = (payload as { kind?: unknown } | undefined)?.kind;
    if (kind !== 'search' && kind !== 'submit' && kind !== 'next') {
      throw new Error('Invalid mirror locator kind');
    }
    return kind;
  }

  private publishingDraftFrom(payload: unknown): {
    sessionId: string;
    articleText: string;
    projectId: string;
    embedBodyLink: boolean;
  } {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid publishing draft');
    }
    const input = payload as Record<string, unknown>;
    if (
      typeof input.sessionId !== 'string'
      || !input.sessionId
      || typeof input.articleText !== 'string'
      || input.articleText.length > 4_000
      || typeof input.projectId !== 'string'
      || !input.projectId
      || typeof input.embedBodyLink !== 'boolean'
    ) throw new Error('Invalid publishing draft');
    return {
      sessionId: input.sessionId,
      articleText: input.articleText,
      projectId: input.projectId,
      embedBodyLink: input.embedBodyLink,
    };
  }

  private publishingFillFrom(payload: unknown): {
    sessionId: string;
    reviewedComment: string;
  } {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid publishing fill request');
    }
    const input = payload as Record<string, unknown>;
    if (
      typeof input.sessionId !== 'string'
      || !input.sessionId
      || typeof input.reviewedComment !== 'string'
    ) throw new Error('Invalid publishing fill request');
    return {
      sessionId: input.sessionId,
      reviewedComment: input.reviewedComment,
    };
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

  private requirePublishingWorkbench(): PublishingWorkbenchController {
    if (!this.options.publishingWorkbench) {
      throw new Error('Publishing workbench is unavailable');
    }
    return this.options.publishingWorkbench;
  }
}

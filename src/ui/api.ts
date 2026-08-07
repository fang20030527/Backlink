import type { AiProvider } from '../ai/providers';
import {
  LocalDatabase,
  type LocalDataSummary,
} from '../local/database';
import { GoogleAuth } from '../platform/chrome';
import type { StorageMode } from '../platform/settings';
import type {
  CollectionSnapshot,
  CreateCollectionRequest,
  LibraryPageQuery,
  LibraryPageResult,
  LibrarySnapshot,
  MirrorTabSummary,
} from '../platform/collection-controller';
import type { MirrorLocatorKind } from '../platform/mirror-locators';
import type {
  PublishingOverview,
  PublishingPageResult,
  PublishingSnapshot,
} from '../platform/publishing-controller';
import type {
  PublishingWorkbenchSnapshot,
} from '../platform/publishing-workbench-controller';
import type { PublishingDraftInput } from '../publishing/workbench';
import type { ProjectProfileInput } from '../projects/profile';
import type { LinkPlacement } from '../core/models';
import type { PageQuery, PagedResult } from './paging';

export interface ProjectProfileItem extends ProjectProfileInput {
  profileRevision: number;
  needsAnchor: boolean;
  valid: boolean;
  error: string;
  legacyCollectionMaxRows?: number | undefined;
  legacyCollectionMaxPages?: number | undefined;
}

export interface AuditItem {
  id: string;
  schemaVersion: 1 | 2;
  projectId: string;
  requestedUrl: string;
  finalUrl: string;
  origin: string;
  domain: string;
  language: string;
  adapter: string;
  articleTitle: string;
  excerpt: string;
  commentBody: string;
  qualityCodes: string[];
  linkPlacement: LinkPlacement | '';
  filledAt: string;
  requiresRegeneration: boolean;
  recoveryMessage: string;
  profile: ProjectProfileItem | null;
}

export interface UiSettingsSnapshot {
  storageMode: StorageMode;
  googleConnected: boolean;
  spreadsheetId: string;
  aiProvider: AiProvider;
  aiModel: string;
  aiBaseUrl: string;
  aiApiKey: string;
  hasAiApiKey: boolean;
  maxRows: number;
  maxPages: number;
}

export interface UiOverviewSnapshot {
  buildId: string;
  activeProjectId: string;
  storageModeSupported: boolean;
  connectionError?: string;
  localData: LocalDataSummary;
  collection: CollectionSnapshot;
  publishing: PublishingOverview & { auditCount: number };
  projects: ProjectProfileItem[];
  settings: UiSettingsSnapshot;
}

export interface UiApi {
  getOverview(): Promise<UiOverviewSnapshot>;
  getPublishingWorkbench(): Promise<PublishingWorkbenchSnapshot>;
  prepareNextPublishingQueue(): Promise<PublishingWorkbenchSnapshot>;
  extractCurrentPublishingTab(): Promise<PublishingWorkbenchSnapshot>;
  savePublishingDraft(
    input: PublishingDraftInput,
  ): Promise<PublishingWorkbenchSnapshot>;
  generatePublishingComment(
    sessionId: string,
  ): Promise<PublishingWorkbenchSnapshot>;
  fillPublishingSession(input: {
    sessionId: string;
    reviewedComment: string;
  }): Promise<PublishingWorkbenchSnapshot>;
  skipPublishingSession(
    sessionId: string,
  ): Promise<PublishingWorkbenchSnapshot>;
  activatePublishingSession(
    sessionId: string,
  ): Promise<PublishingWorkbenchSnapshot>;
  getLibraryPage(query: LibraryPageQuery): Promise<LibraryPageResult>;
  getPublishingPage(query: PageQuery): Promise<PublishingPageResult>;
  getAuditPage(query: PageQuery): Promise<PagedResult<AuditItem>>;
  getAuditItem(id: string): Promise<AuditItem>;
  createCollection(input: CreateCollectionRequest): Promise<string>;
  selectMirrorTab(tabId: number): Promise<MirrorTabSummary>;
  startCollection(taskId: string, tabId: number): Promise<void>;
  pauseCollection(taskId: string): Promise<void>;
  resumeCollection(
    taskId: string,
    tabId?: number,
    grantCandidateAccess?: boolean,
  ): Promise<void>;
  stopCollection(taskId: string): Promise<void>;
  deleteCollection(taskId: string): Promise<void>;
  wakeCollection(): Promise<void>;
  pickMirrorLocator(tabId: number, kind: MirrorLocatorKind): Promise<void>;
  queueLibraryRecords(ids: string[]): Promise<number>;
  reprobeLibraryRecords(ids: string[]): Promise<number>;
  resetMirrorProfile(origin: string): Promise<void>;
  selectCurrentMirrorTab(): Promise<MirrorTabSummary>;
  startPublishing(): Promise<void>;
  pausePublishing(): Promise<void>;
  openTask(id: string): Promise<void>;
  fillAudit(id: string, commentBody: string): Promise<void>;
  verifyAudit(id: string): Promise<void>;
  regenerateAudit(id: string): Promise<void>;
  skipAudit(id: string): Promise<void>;
  saveProject(project: ProjectProfileInput): Promise<void>;
  deleteProject(id: string): Promise<void>;
  selectProject(id: string): Promise<void>;
  saveSettings(settings: UiSettingsSnapshot): Promise<void>;
  reloadExtension(): void;
  connectGoogle(): Promise<void>;
  exportLocalExcel(): Promise<void>;
  exportDiagnostics(): Promise<void>;
}

interface RuntimeUiApiOptions {
  localDatabase?: LocalDatabase;
  downloadLocalExcel?: (database: LocalDatabase) => Promise<void>;
}

async function send<T>(action: string, payload?: unknown): Promise<T> {
  const response = await chrome.runtime.sendMessage({
    type: 'UI_ACTION',
    action,
    payload,
  });
  if (!response?.ok) {
    throw new Error(response?.error ?? `UI action failed: ${action}`);
  }
  return response.data as T;
}

async function requireOrigins(origins: string[]): Promise<void> {
  const unique = [...new Set(origins)];
  const batchSize = 25;
  for (let index = 0; index < unique.length; index += batchSize) {
    const batch = unique.slice(index, index + batchSize);
    if (await chrome.permissions.contains({ origins: batch })) continue;
    const granted = await chrome.permissions.request({ origins: batch });
    if (!granted) {
      throw new Error('未授予候选页面或 AI 服务的站点访问权限');
    }
  }
}

async function grantMirrorOrigin(tabId: number): Promise<void> {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.url) throw new Error('当前标签页没有可授权地址');
  let url: URL;
  try {
    url = new URL(tab.url);
  } catch {
    throw new Error('请选择 HTTP 或 HTTPS 镜像页面');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('请选择 HTTP 或 HTTPS 镜像页面');
  }
  const granted = await chrome.permissions.request({
    origins: [`${url.origin}/*`],
  });
  if (!granted) throw new Error('未授予当前镜像站点访问权限');
}

function originPattern(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('只支持 HTTP 或 HTTPS 地址');
  }
  return `${url.protocol}//${url.host}/*`;
}

export function createRuntimeUiApi(
  options: RuntimeUiApiOptions = {},
): UiApi {
  const exportLocalExcel = options.downloadLocalExcel
    ?? (async (database: LocalDatabase) => {
      const { downloadLocalExcel } = await import('../local/excel-export');
      await downloadLocalExcel(database);
    });
  const selectMirrorTab = async (tabId: number): Promise<MirrorTabSummary> => {
    await grantMirrorOrigin(tabId);
    return send('selectMirrorTab', { tabId });
  };
  const libraryItems = (ids: string[]) => send<Array<{
    id: string;
    sourceUrl: string;
  }>>('getLibraryItems', { ids });
  return {
    getOverview: () => send('getOverview'),
    getPublishingWorkbench: () => send('getPublishingWorkbench'),
    prepareNextPublishingQueue: async () => {
      const target = await send<{ url: string } | null>(
        'getNextPublishingQueueTarget',
      );
      if (target) await requireOrigins([originPattern(target.url)]);
      return send('prepareNextPublishingQueue');
    },
    extractCurrentPublishingTab: async () => {
      await send('clearCurrentPublishingTabs');
      const tab = (await chrome.tabs.query({
        active: true,
        currentWindow: true,
      }))[0];
      if (tab?.id === undefined || !tab.url) {
        throw new Error('找不到当前标签页');
      }
      await requireOrigins([originPattern(tab.url)]);
      return send('extractCurrentPublishingTab', { tabId: tab.id });
    },
    savePublishingDraft: (input) => send('savePublishingDraft', input),
    generatePublishingComment: (sessionId) => send(
      'generatePublishingComment',
      { sessionId },
    ),
    fillPublishingSession: async (input) => {
      const snapshot = await send<PublishingWorkbenchSnapshot>(
        'getPublishingWorkbench',
      );
      if (snapshot.active?.id !== input.sessionId) {
        throw new Error('publishing_session_changed');
      }
      await requireOrigins([
        originPattern(snapshot.active.analysis.pageIdentity.finalUrl),
      ]);
      return send('fillPublishingSession', input);
    },
    skipPublishingSession: (sessionId) => send(
      'skipPublishingSession',
      { sessionId },
    ),
    activatePublishingSession: (sessionId) => send(
      'activatePublishingSession',
      { sessionId },
    ),
    getLibraryPage: (query) => send('getLibraryPage', query),
    getPublishingPage: (query) => send('getPublishingPage', query),
    getAuditPage: (query) => send('getAuditPage', query),
    getAuditItem: (id) => send('getAuditItem', { id }),
    createCollection: (input) => send('createCollection', input),
    selectMirrorTab,
    selectCurrentMirrorTab: async () => {
      const tab = (await chrome.tabs.query({
        active: true,
        currentWindow: true,
      }))[0];
      if (tab?.id === undefined) throw new Error('找不到当前标签页');
      return selectMirrorTab(tab.id);
    },
    startCollection: (taskId, tabId) => send('startCollection', {
      taskId,
      tabId,
    }),
    pauseCollection: (taskId) => send('pauseCollection', { taskId }),
    resumeCollection: async (taskId, tabId, grantCandidateAccess = false) => {
      if (grantCandidateAccess) {
        const candidates = await send<Array<{ sourceUrl: string }>>(
          'getCollectionProbeItems',
          { taskId },
        );
        await requireOrigins(candidates.map(({ sourceUrl }) => (
          originPattern(sourceUrl)
        )));
      }
      return send('resumeCollection', {
        taskId,
        ...(tabId === undefined ? {} : { tabId }),
      });
    },
    stopCollection: (taskId) => send('stopCollection', { taskId }),
    deleteCollection: (taskId) => send('deleteCollection', { taskId }),
    wakeCollection: () => send('wakeCollection'),
    pickMirrorLocator: (tabId, kind) => send('pickMirrorLocator', {
      tabId,
      kind,
    }),
    queueLibraryRecords: async (ids) => {
      const selected = await libraryItems(ids);
      await requireOrigins(selected.map(({ sourceUrl }) => (
        originPattern(sourceUrl)
      )));
      return send('queueLibraryRecords', { ids });
    },
    reprobeLibraryRecords: async (ids) => {
      const selected = await libraryItems(ids);
      await requireOrigins(selected.map(({ sourceUrl }) => (
        originPattern(sourceUrl)
      )));
      return send('reprobeLibraryRecords', { ids });
    },
    resetMirrorProfile: (origin) => send('resetMirrorProfile', { origin }),
    startPublishing: () => send('startPublishing'),
    pausePublishing: () => send('pausePublishing'),
    openTask: (id) => send('openTask', { id }),
    fillAudit: async (id, commentBody) => {
      const audit = await send<AuditItem>('getAuditItem', { id });
      await requireOrigins([originPattern(audit.finalUrl)]);
      await send('fillAudit', { id, commentBody });
    },
    verifyAudit: async (id) => {
      const audit = await send<AuditItem>('getAuditItem', { id });
      await requireOrigins([originPattern(audit.finalUrl)]);
      await send('verifyAudit', { id });
    },
    regenerateAudit: async (id) => {
      const audit = await send<AuditItem>('getAuditItem', { id });
      // Regeneration opens the originally requested URL and may then bind to a
      // redirected final URL. Request only those two exact Origins; do not
      // silently broaden candidate access to all HTTP(S) sites.
      await requireOrigins([
        originPattern(audit.requestedUrl),
        originPattern(audit.finalUrl),
      ]);
      await send('regenerateAudit', { id });
    },
    skipAudit: (id) => send('skipAudit', { id }),
    saveProject: (project) => send('saveProject', project),
    deleteProject: (id) => send('deleteProject', { id }),
    selectProject: (id) => send('selectProject', { id }),
    saveSettings: async (settings) => {
      await requireOrigins([originPattern(settings.aiBaseUrl)]);
      await send('saveSettings', settings);
    },
    reloadExtension: () => chrome.runtime.reload(),
    connectGoogle: async () => {
      await new GoogleAuth().getToken(true);
      await send('connectGoogle');
    },
    exportLocalExcel: () => exportLocalExcel(
      options.localDatabase ?? new LocalDatabase(),
    ),
    exportDiagnostics: async () => {
      const contents = await send<string>('exportDiagnostics');
      const url = URL.createObjectURL(new Blob([contents], {
        type: 'application/json',
      }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `backlink-workflow-diagnostics-${Date.now()}.json`;
      link.click();
      URL.revokeObjectURL(url);
    },
  };
}

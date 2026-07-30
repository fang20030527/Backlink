import type { ProjectConfig } from '../core/models';
import { LocalDatabase } from '../local/database';
import { GoogleAuth } from '../platform/chrome';
import type { StorageMode } from '../platform/settings';
import type {
  CollectionSnapshot,
  CreateCollectionRequest,
  LibrarySnapshot,
  MirrorTabSummary,
} from '../platform/collection-controller';
import type { MirrorLocatorKind } from '../platform/mirror-locators';
import type { PublishingSnapshot } from '../platform/publishing-controller';

export interface AuditItem {
  id: string;
  domain: string;
  language: string;
  adapter: string;
  title: string;
  comment: string;
  checks: string[];
}

export interface UiSnapshot {
  running: boolean;
  activeProjectId: string;
  storageModeSupported: boolean;
  connectionError?: string;
  metrics: { pending: number; skipped: number; published: number };
  currentTask: { id: string; phase: string; url: string } | null;
  localData: {
    queue: number;
    published: number;
    domains: number;
    collectionTasks: number;
    library: number;
  };
  collection: CollectionSnapshot;
  library: LibrarySnapshot;
  publishing: PublishingSnapshot;
  audits: AuditItem[];
  projects: ProjectConfig[];
  settings: {
    storageMode: StorageMode;
    googleConnected: boolean;
    spreadsheetId: string;
    aiProvider: ProjectConfig['aiProvider'];
    aiModel: string;
    aiBaseUrl: string;
    aiApiKey: string;
    hasAiApiKey: boolean;
    maxRows: number;
    maxPages: number;
  };
}

export interface UiApi {
  getSnapshot(): Promise<UiSnapshot>;
  createCollection(input: CreateCollectionRequest): Promise<string>;
  selectMirrorTab(tabId: number): Promise<MirrorTabSummary>;
  startCollection(taskId: string, tabId: number): Promise<void>;
  pauseCollection(taskId: string): Promise<void>;
  resumeCollection(taskId: string, tabId?: number): Promise<void>;
  stopCollection(taskId: string): Promise<void>;
  pickMirrorLocator(
    tabId: number,
    kind: MirrorLocatorKind,
  ): Promise<void>;
  queueLibraryRecords(ids: string[]): Promise<number>;
  reprobeLibraryRecords(ids: string[]): Promise<number>;
  resetMirrorProfile(origin: string): Promise<void>;
  selectCurrentMirrorTab(): Promise<MirrorTabSummary>;
  startPublishing(): Promise<void>;
  pausePublishing(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  openTask(id: string): Promise<void>;
  fillAudit(id: string, comment: string): Promise<void>;
  regenerateAudit(id: string): Promise<void>;
  skipAudit(id: string): Promise<void>;
  saveProject(project: ProjectConfig): Promise<void>;
  selectProject(id: string): Promise<void>;
  saveSettings(settings: UiSnapshot['settings']): Promise<void>;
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
  const granted = await chrome.permissions.request({ origins });
  if (!granted) {
    throw new Error('未授予候选页面或 AI 服务的站点访问权限');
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
  return {
    getSnapshot: () => send('getSnapshot'),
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
    resumeCollection: (taskId, tabId) => send('resumeCollection', {
      taskId,
      ...(tabId === undefined ? {} : { tabId }),
    }),
    stopCollection: (taskId) => send('stopCollection', { taskId }),
    pickMirrorLocator: (tabId, kind) => send('pickMirrorLocator', {
      tabId,
      kind,
    }),
    queueLibraryRecords: (ids) => send('queueLibraryRecords', { ids }),
    reprobeLibraryRecords: (ids) => send('reprobeLibraryRecords', { ids }),
    resetMirrorProfile: (origin) => send('resetMirrorProfile', { origin }),
    startPublishing: async () => {
      await requireOrigins(['http://*/*', 'https://*/*']);
      await send('startPublishing');
    },
    pausePublishing: () => send('pausePublishing'),
    pause: () => send('pause'),
    resume: async () => {
      await requireOrigins(['http://*/*', 'https://*/*']);
      await send('resume');
    },
    openTask: (id) => send('openTask', { id }),
    fillAudit: async (id, comment) => {
      await requireOrigins(['http://*/*', 'https://*/*']);
      await send('fillAudit', { id, comment });
    },
    regenerateAudit: (id) => send('regenerateAudit', { id }),
    skipAudit: (id) => send('skipAudit', { id }),
    saveProject: async (project) => {
      await requireOrigins([originPattern(project.apiBaseUrl)]);
      await send('saveProject', project);
    },
    selectProject: (id) => send('selectProject', { id }),
    saveSettings: async (settings) => {
      await requireOrigins([originPattern(settings.aiBaseUrl)]);
      await send('saveSettings', settings);
    },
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

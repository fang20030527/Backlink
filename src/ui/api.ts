import type { ProjectConfig } from '../core/models';
import { LocalDatabase } from '../local/database';
import { GoogleAuth } from '../platform/chrome';
import type { StorageMode } from '../platform/settings';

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
  localData: { queue: number; published: number; domains: number };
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
  return {
    getSnapshot: () => send('getSnapshot'),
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

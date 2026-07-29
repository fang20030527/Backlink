import type { ProjectConfig } from '../core/models';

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
  metrics: { pending: number; skipped: number; published: number };
  currentTask: { id: string; phase: string; url: string } | null;
  audits: AuditItem[];
  projects: ProjectConfig[];
  settings: {
    googleConnected: boolean;
    spreadsheetId: string;
    aiProvider: ProjectConfig['aiProvider'];
    aiBaseUrl: string;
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
  saveSettings(settings: UiSnapshot['settings']): Promise<void>;
  connectGoogle(): Promise<void>;
  exportDiagnostics(): Promise<void>;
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

export function createRuntimeUiApi(): UiApi {
  return {
    getSnapshot: () => send('getSnapshot'),
    pause: () => send('pause'),
    resume: () => send('resume'),
    openTask: (id) => send('openTask', { id }),
    fillAudit: (id, comment) => send('fillAudit', { id, comment }),
    regenerateAudit: (id) => send('regenerateAudit', { id }),
    skipAudit: (id) => send('skipAudit', { id }),
    saveProject: (project) => send('saveProject', project),
    saveSettings: (settings) => send('saveSettings', settings),
    connectGoogle: () => send('connectGoogle'),
    exportDiagnostics: () => send('exportDiagnostics'),
  };
}

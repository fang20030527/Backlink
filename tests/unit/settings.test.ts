import { describe, expect, it } from 'vitest';
import type { ProjectConfig } from '../../src/core/models';
import {
  DEFAULT_APP_SETTINGS,
  SettingsStore,
  type StorageAreaLike,
} from '../../src/platform/settings';

const project: ProjectConfig = {
  id: 'project-1',
  name: 'Arcade Games',
  siteUrl: 'https://games.example/',
  siteDescription: 'Browser puzzle games',
  keywords: ['puzzle', 'strategy'],
  language: 'en',
  authorName: 'Alex',
  authorEmail: 'alex@example.com',
  commentStyle: 'Helpful and concise',
  aiProvider: 'gemini',
  model: 'gemini-test',
  apiBaseUrl: 'https://generativelanguage.googleapis.com/',
  publishMode: 'manual',
  allowlistedDomains: [],
  discoveryProvider: 'ahrefs',
  perDomainDelayMs: 60_000,
  globalDelayMs: 10_000,
};

class MemoryStorageArea implements StorageAreaLike {
  readonly values: Record<string, unknown> = {};

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.values[key] };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    Object.assign(this.values, items);
  }
}

describe('project settings', () => {
  it('stores projects in the injected local storage area and updates by ID', async () => {
    const area = new MemoryStorageArea();
    const store = new SettingsStore(area);

    await store.saveProject(project);
    await store.saveProject({ ...project, name: 'Updated Games' });

    expect(await store.getProjects()).toEqual([{ ...project, name: 'Updated Games' }]);
  });

  it('preserves a stored API key when a settings form sends a blank key', async () => {
    const area = new MemoryStorageArea();
    const store = new SettingsStore(area);

    expect(await store.getAppSettings()).toEqual(DEFAULT_APP_SETTINGS);
    await store.saveAppSettings({
      spreadsheetId: 'sheet-1',
      activeProjectId: 'project-1',
      running: true,
      aiApiKey: 'secret-key',
      maxRows: 500,
      maxPages: 8,
      googleConnected: true,
    });
    await store.saveAppSettings({ aiApiKey: '' });

    expect(await store.getAppSettings()).toMatchObject({
      spreadsheetId: 'sheet-1',
      activeProjectId: 'project-1',
      running: true,
      aiApiKey: 'secret-key',
      maxRows: 500,
      maxPages: 8,
      googleConnected: true,
    });
  });
});

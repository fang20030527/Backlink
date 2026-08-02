import { describe, expect, it } from 'vitest';
import {
  EVOLINK_DEEPSEEK_V4_PRESET,
  getAiProviderPreset,
} from '../../src/ai/providers';
import {
  DEFAULT_APP_SETTINGS,
  SettingsStore,
  type StorageAreaLike,
} from '../../src/platform/settings';

const project = {
  id: 'project-1',
  title: 'Arcade Games',
  url: 'https://games.example/',
  description: 'Browser puzzle games',
  anchorText: 'browser puzzle games',
  email: 'alex@example.com',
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

describe('application settings and project boundary', () => {
  it('migrates a legacy running workflow to two paused workflows', async () => {
    const area = new MemoryStorageArea();
    area.values.appSettings = { ...DEFAULT_APP_SETTINGS, running: true };

    const settings = await new SettingsStore(area).getAppSettings();

    expect(settings.collectionRunning).toBe(false);
    expect(settings.publishingRunning).toBe(false);
    expect(settings).not.toHaveProperty('running');
  });

  it('defaults a new installation to local storage and EvoLink V4', async () => {
    const store = new SettingsStore(new MemoryStorageArea());

    await expect(store.getAppSettings()).resolves.toMatchObject({
      storageMode: 'local',
      collectionRunning: false,
      publishingRunning: false,
      aiProvider: 'evolink-deepseek-v4',
      aiModel: 'deepseek-v4-flash',
      aiBaseUrl: 'https://direct.evolink.ai/v1',
    });
    expect(EVOLINK_DEEPSEEK_V4_PRESET).toEqual({
      provider: 'evolink-deepseek-v4',
      label: 'EvoLink / DeepSeek V4',
      model: 'deepseek-v4-flash',
      baseUrl: 'https://direct.evolink.ai/v1',
    });
    expect(getAiProviderPreset('evolink-deepseek-v4'))
      .toBe(EVOLINK_DEEPSEEK_V4_PRESET);
  });

  it('preserves an explicitly stored app-level Gemini configuration', async () => {
    const area = new MemoryStorageArea();
    area.values.appSettings = {
      ...DEFAULT_APP_SETTINGS,
      aiProvider: 'gemini',
      aiModel: 'gemini-2.5-flash',
      aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    };

    await expect(new SettingsStore(area).getAppSettings()).resolves.toMatchObject({
      aiProvider: 'gemini',
      aiModel: 'gemini-2.5-flash',
      aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    });
  });

  it.each([
    [{ spreadsheetId: 'sheet-1', googleConnected: false }, 'google'],
    [{ spreadsheetId: '', googleConnected: true }, 'google'],
    [{ spreadsheetId: '', googleConnected: false }, 'local'],
  ] as const)('migrates legacy settings %j to %s mode', async (legacy, expectedMode) => {
    const area = new MemoryStorageArea();
    const legacySettings: Record<string, unknown> = {
      ...DEFAULT_APP_SETTINGS,
      ...legacy,
    };
    delete legacySettings.storageMode;
    area.values.appSettings = legacySettings;

    expect((await new SettingsStore(area).getAppSettings()).storageMode)
      .toBe(expectedMode);
  });

  it('stops both workflows when the storage mode changes', async () => {
    const area = new MemoryStorageArea();
    const store = new SettingsStore(area);
    await store.saveAppSettings({ collectionRunning: true, publishingRunning: true });

    const switched = await store.saveAppSettings({ storageMode: 'google' });

    expect(switched).toMatchObject({
      storageMode: 'google',
      collectionRunning: false,
      publishingRunning: false,
    });
  });

  it('delegates project writes to the five-field profile repository', async () => {
    const area = new MemoryStorageArea();
    const store = new SettingsStore(area);

    await store.saveProject(project);
    await store.saveProject({ ...project, title: 'Updated Games' });

    expect(await store.getProjects()).toEqual([expect.objectContaining({
      ...project,
      title: 'Updated Games',
      schemaVersion: 2,
      profileRevision: 2,
      needsAnchor: false,
    })]);
    expect((area.values.projects as Array<Record<string, unknown>>)[0])
      .toMatchObject({
        name: 'Updated Games',
        authorName: 'Updated Games',
        siteUrl: project.url,
        authorEmail: project.email,
      });
  });

  it('preserves a stored API key when a settings form sends a blank key', async () => {
    const store = new SettingsStore(new MemoryStorageArea());
    await store.saveAppSettings({
      spreadsheetId: 'sheet-1',
      activeProjectId: 'project-1',
      publishingRunning: true,
      aiApiKey: 'secret-key',
      maxRows: 500,
      maxPages: 8,
      googleConnected: true,
    });
    await store.saveAppSettings({ aiApiKey: '' });

    await expect(store.getAppSettings()).resolves.toMatchObject({
      spreadsheetId: 'sheet-1',
      activeProjectId: 'project-1',
      publishingRunning: true,
      aiApiKey: 'secret-key',
      maxRows: 500,
      maxPages: 8,
      googleConnected: true,
    });
  });
});

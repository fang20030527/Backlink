import { describe, expect, it } from 'vitest';
import {
  EVOLINK_DEEPSEEK_V4_PRESET,
  getAiProviderPreset,
} from '../../src/ai/providers';
import type { ProjectConfig } from '../../src/core/models';
import {
  DEFAULT_APP_SETTINGS,
  projectConfigSchema,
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
  collectionMaxRows: 1_000,
  collectionMaxPages: 20,
  allowBodyLinkFallback: true,
  extraSpamDomainTokens: [],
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
  it('migrates a legacy running workflow to two paused workflows', async () => {
    const area = new MemoryStorageArea();
    area.values.appSettings = {
      ...DEFAULT_APP_SETTINGS,
      running: true,
    };
    const settings = await new SettingsStore(area).getAppSettings();

    expect(settings.collectionRunning).toBe(false);
    expect(settings.publishingRunning).toBe(false);
    expect(settings).not.toHaveProperty('running');
  });

  it('defaults a new installation to local storage', async () => {
    const store = new SettingsStore(new MemoryStorageArea());

    await expect(store.getAppSettings()).resolves.toMatchObject({
      storageMode: 'local',
      collectionRunning: false,
      publishingRunning: false,
      aiProvider: 'evolink-deepseek-v4',
      aiModel: 'deepseek-v4-flash',
      aiBaseUrl: 'https://direct.evolink.ai/v1',
    });
  });

  it('preserves an explicitly stored Gemini configuration', async () => {
    const area = new MemoryStorageArea();
    area.values.appSettings = {
      ...DEFAULT_APP_SETTINGS,
      aiProvider: 'gemini',
      aiModel: 'gemini-2.5-flash',
      aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    };

    await expect(new SettingsStore(area).getAppSettings())
      .resolves.toMatchObject({
        aiProvider: 'gemini',
        aiModel: 'gemini-2.5-flash',
        aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      });
  });

  it('does not rewrite a stored Gemini project when defaults change', async () => {
    const area = new MemoryStorageArea();
    area.values.projects = [project];

    await expect(new SettingsStore(area).getProjects())
      .resolves.toEqual([project]);
  });

  it.each([
    [{ spreadsheetId: 'sheet-1', googleConnected: false }, 'google'],
    [{ spreadsheetId: '', googleConnected: true }, 'google'],
    [{ spreadsheetId: '', googleConnected: false }, 'local'],
  ] as const)(
    'migrates legacy settings %j to %s mode',
    async (legacy, expectedMode) => {
      const area = new MemoryStorageArea();
      const legacySettings: Record<string, unknown> = {
        ...DEFAULT_APP_SETTINGS,
        ...legacy,
      };
      delete legacySettings.storageMode;
      area.values.appSettings = legacySettings;
      const store = new SettingsStore(area);

      expect((await store.getAppSettings()).storageMode).toBe(expectedMode);
    },
  );

  it('stops a running workflow when the storage mode changes', async () => {
    const area = new MemoryStorageArea();
    const store = new SettingsStore(area);
    await store.saveAppSettings({
      collectionRunning: true,
      publishingRunning: true,
    });

    const switched = await store.saveAppSettings({ storageMode: 'google' });

    expect(switched.storageMode).toBe('google');
    expect(switched.collectionRunning).toBe(false);
    expect(switched.publishingRunning).toBe(false);
  });

  it('defines and accepts the EvoLink DeepSeek V4 preset', () => {
    expect(EVOLINK_DEEPSEEK_V4_PRESET).toEqual({
      provider: 'evolink-deepseek-v4',
      label: 'EvoLink / DeepSeek V4',
      model: 'deepseek-v4-flash',
      baseUrl: 'https://direct.evolink.ai/v1',
    });
    expect(getAiProviderPreset('evolink-deepseek-v4'))
      .toBe(EVOLINK_DEEPSEEK_V4_PRESET);
    expect(getAiProviderPreset('gemini')).toBeNull();
    expect(projectConfigSchema.parse({
      ...project,
      aiProvider: 'evolink-deepseek-v4',
      model: 'deepseek-v4-flash',
      apiBaseUrl: 'https://direct.evolink.ai/v1',
    })).toMatchObject({
      aiProvider: 'evolink-deepseek-v4',
      model: 'deepseek-v4-flash',
    });
  });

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
      publishingRunning: true,
      aiApiKey: 'secret-key',
      maxRows: 500,
      maxPages: 8,
      googleConnected: true,
    });
    await store.saveAppSettings({ aiApiKey: '' });

    expect(await store.getAppSettings()).toMatchObject({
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

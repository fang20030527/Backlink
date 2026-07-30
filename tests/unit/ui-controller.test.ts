import { describe, expect, it, vi } from 'vitest';
import type { ProjectConfig } from '../../src/core/models';
import {
  SettingsStore,
  type StorageAreaLike,
} from '../../src/platform/settings';
import { UiController } from '../../src/platform/ui-controller';

class MemoryStorageArea implements StorageAreaLike {
  readonly values: Record<string, unknown> = {};

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.values[key] };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    Object.assign(this.values, items);
  }
}

const project: ProjectConfig = {
  id: 'project-1',
  name: 'Arcade Games',
  siteUrl: 'https://games.example/',
  siteDescription: 'Browser puzzle games',
  keywords: ['puzzle'],
  language: 'en',
  authorName: 'Alex',
  authorEmail: 'alex@example.com',
  commentStyle: 'Helpful',
  aiProvider: 'gemini',
  model: 'gemini-test',
  apiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  publishMode: 'manual',
  allowlistedDomains: [],
  discoveryProvider: 'ahrefs',
  perDomainDelayMs: 60_000,
  globalDelayMs: 10_000,
};

describe('UI settings boundary', () => {
  it('redacts the stored key and persists the selected AI model', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveProject(project);
    await settings.saveAppSettings({
      activeProjectId: project.id,
      aiApiKey: 'stored-test-secret',
    });
    const controller = new UiController({
      auth: {} as never,
      api: {} as never,
      settings,
      audits: { list: vi.fn().mockResolvedValue([]) } as never,
      candidate: {} as never,
      workflow: { queueRows: vi.fn().mockResolvedValue([]) } as never,
      diagnostics: {} as never,
    });

    const before = await controller.snapshot();
    expect(before.settings).toMatchObject({
      aiApiKey: '',
      hasAiApiKey: true,
      aiModel: 'gemini-test',
    });

    await controller.dispatch('saveSettings', {
      ...before.settings,
      aiProvider: 'evolink-deepseek-v4',
      aiModel: 'deepseek-v4-flash',
      aiBaseUrl: 'https://direct.evolink.ai/v1',
    });

    expect(await settings.getProject(project.id)).toMatchObject({
      aiProvider: 'evolink-deepseek-v4',
      model: 'deepseek-v4-flash',
      apiBaseUrl: 'https://direct.evolink.ai/v1',
    });
    expect((await settings.getAppSettings()).aiApiKey)
      .toBe('stored-test-secret');
  });

  it('does not mark Google connected when Spreadsheet setup fails', async () => {
    const settings = new SettingsStore(new MemoryStorageArea());
    await settings.saveAppSettings({ spreadsheetId: 'sheet-1' });
    const controller = new UiController({
      auth: { getToken: vi.fn().mockResolvedValue('token-1') } as never,
      api: {
        getSpreadsheet: vi.fn().mockRejectedValue(
          new Error('Spreadsheet 无法访问'),
        ),
      } as never,
      settings,
      audits: {} as never,
      candidate: {} as never,
      workflow: {} as never,
      diagnostics: {} as never,
    });

    await expect(controller.dispatch('connectGoogle'))
      .rejects.toThrow('Spreadsheet 无法访问');
    expect((await settings.getAppSettings()).googleConnected).toBe(false);
  });
});

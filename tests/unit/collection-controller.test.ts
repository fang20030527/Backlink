import { describe, expect, it, vi } from 'vitest';
import { CollectionController } from '../../src/platform/collection-controller';
import { PublishingController } from '../../src/platform/publishing-controller';
import {
  SettingsStore,
  type StorageAreaLike,
} from '../../src/platform/settings';

class MemoryArea implements StorageAreaLike {
  values: Record<string, unknown> = {};

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.values[key] };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    Object.assign(this.values, items);
  }
}

describe('separate workflow controllers', () => {
  it('creates a collection task without requiring an AI key', async () => {
    const collection = {
      create: vi.fn().mockResolvedValue({ id: 'task-1' }),
    };
    const controller = new CollectionController({
      collection: collection as never,
      mirror: {} as never,
    });

    await expect(controller.createCollection({
      projectId: 'project-1',
      targetDomainsText: 'one.example\ntwo.example',
      maxRows: 100,
      maxPages: 5,
    })).resolves.toBe('task-1');
    expect(collection.create).toHaveBeenCalledWith({
      projectId: 'project-1',
      targetDomains: ['one.example', 'two.example'],
      maxRows: 100,
      maxPages: 5,
    });
  });

  it('starts collection independently from publishing credentials', async () => {
    const start = vi.fn().mockResolvedValue(undefined);
    const collection = new CollectionController({
      collection: { start } as never,
      mirror: {} as never,
    });

    await expect(collection.startCollection('task-1', 42))
      .resolves.toBeUndefined();
    expect(start).toHaveBeenCalledWith('task-1', 42);
  });

  it('requires an AI key only when publishing starts', async () => {
    const settings = new SettingsStore(new MemoryArea());
    await settings.saveAppSettings({
      storageMode: 'local',
      activeProjectId: 'project-1',
    });
    const publishing = new PublishingController({
      settings,
      workflow: { wake: vi.fn() } as never,
      localDatabase: {
        verify: vi.fn().mockResolvedValue(undefined),
      },
    });

    await expect(publishing.start()).rejects.toThrow(
      '请先保存 AI API Key',
    );
    expect((await settings.getAppSettings()).publishingRunning).toBe(false);
  });
});

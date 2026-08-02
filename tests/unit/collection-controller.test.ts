import { describe, expect, it, vi } from 'vitest';
import type {
  BacklinkLibraryRecord,
  CollectionTask,
} from '../../src/collection/models';
import type { BacklinkQueueRow } from '../../src/core/models';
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

const baseTask: CollectionTask = {
  id: 'task-base',
  projectId: 'project-1',
  provider: 'semrush',
  targetDomains: ['target.example'],
  currentTargetIndex: 0,
  currentPage: 1,
  workOrigin: '',
  maxRows: 100,
  maxPages: 5,
  status: 'completed',
  resumeStatus: '',
  pauseReason: '',
  capturedCount: 0,
  filteredCount: 0,
  eligibleCount: 0,
  consecutiveEmptyPages: 0,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
};

function libraryRecord(index: number): BacklinkLibraryRecord {
  return {
    id: `row-${index}`,
    collectionTaskId: index < 120 ? 'task-a' : 'task-b',
    projectId: 'project-1',
    targetDomain: 'target.example',
    sourceUrl: `https://source.example/${index}`,
    sourceDomain: 'source.example',
    linkType: 'text',
    activityStatus: 'active',
    newLostStatus: 'new',
    authorityScore: 20,
    followType: 'follow',
    rawMetrics: {},
    sourceIndex: index,
    urlScore: 10,
    state: index % 2 === 0 ? 'eligible' : 'ineligible',
    filterReason: index % 2 === 0 ? '' : 'not_blog',
    dedupeWinnerId: '',
    pageTitle: `Source ${index}`,
    commentAdapter: '',
    latestCommentAt: '',
    linkPlacement: '',
    probedAt: '',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  };
}

describe('CollectionController', () => {
  it('returns newest tasks first with deterministic ID tie-breaking', async () => {
    const tasks = [
      { ...baseTask, id: 'task-a', createdAt: '2026-08-01T01:00:00.000Z' },
      { ...baseTask, id: 'task-c', createdAt: '2026-08-02T01:00:00.000Z' },
      { ...baseTask, id: 'task-b', createdAt: '2026-08-02T01:00:00.000Z' },
    ];
    const collection = {
      list: vi.fn().mockResolvedValue(tasks),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    const controller = new CollectionController({
      collection: collection as never,
      mirror: {} as never,
    });

    await expect(controller.snapshot('project-1', false)).resolves.toMatchObject({
      tasks: [
        { id: 'task-c' },
        { id: 'task-b' },
        { id: 'task-a' },
      ],
    });
    await controller.deleteCollection('task-b');
    expect(collection.delete).toHaveBeenCalledWith('task-b');
    expect(tasks.map(({ id }) => id)).toEqual(['task-a', 'task-c', 'task-b']);
  });

  it('returns a bounded filtered library page with total metadata', async () => {
    const records = Array.from({ length: 130 }, (_, index) => (
      libraryRecord(index)
    ));
    const controller = new CollectionController({
      collection: {
        libraryRecords: vi.fn().mockResolvedValue(records),
      } as never,
      mirror: {} as never,
    });

    const result = await controller.libraryPage('project-1', {
      page: 0,
      pageSize: 100,
      taskId: 'task-a',
      state: 'eligible',
      targetDomain: '',
      filterReason: '',
    });

    expect(result.total).toBe(60);
    expect(result.rows).toHaveLength(60);
    expect(result.rows.every(({ state }) => state === 'eligible')).toBe(true);
    expect(result.targetDomains).toEqual(['target.example']);
    expect(result.filterReasons).toEqual(['not_blog']);
  });

  it('reads only selected library items for permission checks', async () => {
    const selected = [libraryRecord(1), libraryRecord(2)];
    const libraryRecordsByIds = vi.fn().mockResolvedValue(selected);
    const controller = new CollectionController({
      collection: { libraryRecordsByIds } as never,
      mirror: {} as never,
    });

    await expect(controller.libraryItems(['row-1', 'row-2']))
      .resolves.toEqual([
        { id: 'row-1', sourceUrl: 'https://source.example/1' },
        { id: 'row-2', sourceUrl: 'https://source.example/2' },
      ]);
    expect(libraryRecordsByIds).toHaveBeenCalledWith(['row-1', 'row-2']);
  });
});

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
    await settings.saveProject({
      id: 'project-1',
      title: 'Arcade Atlas',
      url: 'https://games.example/',
      description: 'Browser strategy games',
      anchorText: 'Arcade strategy guide',
      email: 'editor@example.com',
    });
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
      'ai_not_configured',
    );
    expect((await settings.getAppSettings()).publishingRunning).toBe(false);
  });

  it('returns only the requested publishing page', async () => {
    const rows = Array.from({ length: 130 }, (_, index) => ({
      id: `queue-${index}`,
    })) as BacklinkQueueRow[];
    const publishing = new PublishingController({
      settings: new SettingsStore(new MemoryArea()),
      workflow: {
        queueRows: vi.fn().mockResolvedValue(rows),
      } as never,
      localDatabase: {} as never,
    });

    await expect(publishing.page({
      page: 1,
      pageSize: 100,
    })).resolves.toMatchObject({
      rows: rows.slice(100),
      total: 130,
      page: 1,
      pageSize: 100,
    });
  });
});

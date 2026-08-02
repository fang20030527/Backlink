import { describe, expect, it, vi } from 'vitest';
import type { CollectionTask } from '../../src/collection/models';
import { CollectionController } from '../../src/platform/collection-controller';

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
});

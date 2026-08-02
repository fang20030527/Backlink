import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
} from '../../src/core/models';
import type {
  BacklinkLibraryRecord,
  CollectionTask,
} from '../../src/collection/models';
import {
  LOCAL_DATABASE_NAME,
  LocalDatabase,
  transactionComplete,
} from '../../src/local/database';
import { createLocalWorkflowStores } from '../../src/local/repositories';

const pending: BacklinkQueueRow = {
  id: 'queue-1',
  projectId: 'project-1',
  url: 'https://blog.example/article/',
  sourceDomain: 'blog.example',
  sourceType: 'ahrefs',
  referrerUrl: 'https://app.ahrefs.com/backlinks',
  pageType: 'unknown',
  status: 'pending',
  skipReason: '',
  claimedBy: '',
  leaseUntil: '',
  libraryRecordId: '',
  collectionTaskId: '',
  linkPlacement: '',
  submissionAttemptId: '',
  submissionStartedAt: '',
  createdAt: '2026-07-30T00:00:00.000Z',
  updatedAt: '2026-07-30T00:00:00.000Z',
};

const published: PublishedLogRow = {
  id: 'log-1',
  queueId: 'queue-1',
  projectId: 'project-1',
  url: pending.url,
  mode: 'manual',
  comment: 'A relevant comment.',
  submittedAt: '2026-07-30T01:00:00.000Z',
  result: 'pending_moderation',
  resultUrl: '',
};

const domain: DiscoveredDomainRow = {
  id: 'domain-1',
  projectId: 'project-1',
  domain: 'next.example',
  sourceUrl: pending.url,
  sourceProvider: 'ahrefs',
  status: 'new',
  skipReason: '',
  claimedBy: '',
  leaseUntil: '',
  discoveredAt: '2026-07-30T01:00:00.000Z',
  updatedAt: '2026-07-30T01:00:00.000Z',
};

const collectionTask: CollectionTask = {
  id: 'collection-1',
  projectId: 'project-1',
  provider: 'semrush',
  targetDomains: ['target.example'],
  currentTargetIndex: 0,
  currentPage: 1,
  workOrigin: 'https://mirror.example',
  maxRows: 100,
  maxPages: 5,
  status: 'paused',
  resumeStatus: 'collecting',
  pauseReason: 'user_paused',
  capturedCount: 2,
  filteredCount: 1,
  eligibleCount: 0,
  consecutiveEmptyPages: 0,
  createdAt: '2026-07-30T00:00:00.000Z',
  updatedAt: '2026-07-30T00:01:00.000Z',
};

const libraryRow: BacklinkLibraryRecord = {
  id: 'library-1',
  collectionTaskId: collectionTask.id,
  projectId: collectionTask.projectId,
  targetDomain: 'target.example',
  sourceUrl: 'https://blog.example/blog/guide/',
  sourceDomain: 'blog.example',
  linkType: 'text',
  activityStatus: 'active',
  newLostStatus: 'new',
  authorityScore: 18,
  followType: 'nofollow',
  rawMetrics: { anchor: 'Guide' },
  sourceIndex: 0,
  urlScore: 6,
  state: 'awaiting_probe',
  filterReason: '',
  dedupeWinnerId: '',
  pageTitle: '',
  commentAdapter: '',
  latestCommentAt: '',
  linkPlacement: '',
  probedAt: '',
  createdAt: '2026-07-30T00:00:00.000Z',
  updatedAt: '2026-07-30T00:01:00.000Z',
};

function localStores() {
  const database = new LocalDatabase(new IDBFactory());
  return { database, stores: createLocalWorkflowStores(database) };
}

describe('local IndexedDB storage', () => {
  it('creates all five workflow stores and verifies read/write access', async () => {
    const database = new LocalDatabase(new IDBFactory());

    await expect(database.verify()).resolves.toBeUndefined();
    await expect(database.snapshot()).resolves.toEqual({
      queue: [],
      published: [],
      domains: [],
      collectionTasks: [],
      library: [],
    });
  });

  it('upgrades v1 without deleting publishing data', async () => {
    const factory = new IDBFactory();
    const request = factory.open(LOCAL_DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      for (const name of [
        'backlink_queue',
        'published_log',
        'discovered_domains',
      ]) {
        request.result.createObjectStore(name, { keyPath: 'id' });
      }
      request.transaction?.objectStore('backlink_queue').put({
        ...pending,
        libraryRecordId: undefined,
        collectionTaskId: undefined,
        linkPlacement: undefined,
        submissionAttemptId: undefined,
        submissionStartedAt: undefined,
      });
    };
    await new Promise<void>((resolve, reject) => {
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });

    const snapshot = await new LocalDatabase(factory).snapshot();

    expect(snapshot.queue).toEqual([pending]);
    expect(snapshot.collectionTasks).toEqual([]);
    expect(snapshot.library).toEqual([]);
  });

  it('persists unique queue, log, and domain rows', async () => {
    const { database, stores } = localStores();

    await stores.queue.upsert([pending, pending]);
    await stores.logs.append(published);
    await stores.domains.upsert([domain, domain]);

    await expect(database.snapshot()).resolves.toEqual({
      queue: [pending],
      published: [published],
      domains: [domain],
      collectionTasks: [],
      library: [],
    });
  });

  it('makes manual verification log append idempotent by log ID', async () => {
    const { database, stores } = localStores();

    await stores.logs.append(published);
    await stores.logs.append({
      ...published,
      result: 'published',
    });

    await expect(database.snapshot()).resolves.toMatchObject({
      published: [{ ...published, result: 'published' }],
    });
  });

  it('saves and reads collection tasks and library records', async () => {
    const { stores } = localStores();

    await stores.collectionTasks.save(collectionTask);
    await stores.library.upsert([libraryRow]);

    await expect(stores.collectionTasks.get(collectionTask.id))
      .resolves.toEqual(collectionTask);
    await expect(stores.collectionTasks.list(collectionTask.projectId))
      .resolves.toEqual([collectionTask]);
    await expect(stores.library.get(libraryRow.id)).resolves.toEqual(libraryRow);
    await expect(stores.library.list(collectionTask.projectId))
      .resolves.toEqual([libraryRow]);
  });

  it('removes one collection task without deleting linked library records', async () => {
    const { stores } = localStores();
    const otherTask = {
      ...collectionTask,
      id: 'collection-2',
      createdAt: '2026-07-30T00:02:00.000Z',
    };
    await stores.collectionTasks.save(collectionTask);
    await stores.collectionTasks.save(otherTask);
    await stores.library.upsert([libraryRow]);

    await stores.collectionTasks.remove(collectionTask.id);

    await expect(stores.collectionTasks.list()).resolves.toEqual([otherTask]);
    await expect(stores.library.get(libraryRow.id)).resolves.toEqual(libraryRow);
  });

  it('claims a queue row once while its lease is active', async () => {
    const { stores } = localStores();
    await stores.queue.upsert([pending]);
    const now = new Date('2026-07-30T02:00:00.000Z');

    const first = await stores.queue.claimNext('worker-a', now);
    const second = await stores.queue.claimNext('worker-b', now);

    expect(first).toMatchObject({
      status: 'claimed',
      claimedBy: 'worker-a',
      leaseUntil: '2026-07-30T02:05:00.000Z',
    });
    expect(second).toBeNull();
  });

  it('reclaims an expired queue lease and preserves terminal rows on upsert', async () => {
    const { stores } = localStores();
    await stores.queue.upsert([{
      ...pending,
      status: 'claimed',
      claimedBy: 'old-worker',
      leaseUntil: '2026-07-30T01:00:00.000Z',
    }]);

    const reclaimed = await stores.queue.claimNext(
      'new-worker',
      new Date('2026-07-30T02:00:00.000Z'),
    );
    await stores.queue.transition(
      pending.id,
      'claimed',
      'processing',
      {},
      new Date('2026-07-30T02:01:00.000Z'),
    );
    await stores.queue.transition(
      pending.id,
      'processing',
      'filled',
      {
        submissionAttemptId: 'attempt-1',
        submissionStartedAt: '2026-07-30T02:02:00.000Z',
      },
      new Date('2026-07-30T02:02:00.000Z'),
    );
    await stores.queue.transition(
      pending.id,
      'filled',
      'published',
      {},
      new Date('2026-07-30T02:03:00.000Z'),
    );
    await stores.queue.upsert([pending]);

    expect(reclaimed?.claimedBy).toBe('new-worker');
    await expect(stores.queue.list()).resolves.toEqual([
      expect.objectContaining({
        id: pending.id,
        status: 'published',
        submissionAttemptId: 'attempt-1',
        updatedAt: '2026-07-30T02:03:00.000Z',
      }),
    ]);
  });

  it('rejects a transition owned by another worker', async () => {
    const { stores } = localStores();
    await stores.queue.upsert([{
      ...pending,
      status: 'claimed',
      claimedBy: 'worker-a',
      leaseUntil: '2026-07-30T02:05:00.000Z',
    }]);

    await expect(stores.queue.transition(
      pending.id,
      'claimed',
      'processing',
      { expectedClaimedBy: 'worker-b' },
    )).rejects.toThrow('owned by another worker');
  });

  it('rejects an unexpected transition without changing the row', async () => {
    const { stores } = localStores();
    await stores.queue.upsert([pending]);

    await expect(
      stores.queue.transition('queue-1', 'processing', 'failed', {}),
    ).rejects.toThrow('expected state processing');
    await expect(stores.queue.list()).resolves.toEqual([pending]);
  });

  it('leases and completes a discovered domain', async () => {
    const { database, stores } = localStores();
    await stores.domains.upsert([domain]);
    await stores.domains.claimNext(
      'worker-a',
      new Date('2026-07-30T03:00:00.000Z'),
    );
    await stores.domains.complete(
      'domain-1',
      'processed',
      '',
      new Date('2026-07-30T03:01:00.000Z'),
    );

    expect((await database.snapshot()).domains[0]).toMatchObject({
      status: 'processed',
      updatedAt: '2026-07-30T03:01:00.000Z',
    });
  });

  it('reports a corrupt record without deleting or echoing it', async () => {
    const { database } = localStores();
    const db = await database.open();
    const transaction = db.transaction('backlink_queue', 'readwrite');
    const done = transactionComplete(transaction);
    transaction.objectStore('backlink_queue').put({
      id: '',
      secret: 'must-not-appear',
    });
    await done;

    let message = '';
    try {
      await database.snapshot();
    } catch (reason) {
      message = reason instanceof Error ? reason.message : String(reason);
    }

    expect(message).toBe(
      '本地数据包含无法识别的记录：backlink_queue',
    );
    expect(message).not.toContain('must-not-appear');
  });
});

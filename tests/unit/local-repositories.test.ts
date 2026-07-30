import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
} from '../../src/core/models';
import {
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

function localStores() {
  const database = new LocalDatabase(new IDBFactory());
  return { database, stores: createLocalWorkflowStores(database) };
}

describe('local IndexedDB storage', () => {
  it('creates the three workflow stores and verifies read/write access', async () => {
    const database = new LocalDatabase(new IDBFactory());

    await expect(database.verify()).resolves.toBeUndefined();
    await expect(database.snapshot()).resolves.toEqual({
      queue: [],
      published: [],
      domains: [],
    });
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
    });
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
      'published',
      {},
      new Date('2026-07-30T02:02:00.000Z'),
    );
    await stores.queue.upsert([pending]);

    expect(reclaimed?.claimedBy).toBe('new-worker');
    await expect(stores.queue.list()).resolves.toEqual([
      expect.objectContaining({
        id: pending.id,
        status: 'published',
        updatedAt: '2026-07-30T02:02:00.000Z',
      }),
    ]);
  });

  it('rejects an unexpected transition without changing the row', async () => {
    const { stores } = localStores();
    await stores.queue.upsert([pending]);

    await expect(
      stores.queue.transition('queue-1', 'processing', 'published', {}),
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

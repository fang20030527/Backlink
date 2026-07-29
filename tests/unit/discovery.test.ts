import { describe, expect, it, vi } from 'vitest';
import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
} from '../../src/core/models';
import type { CapturedBacklink } from '../../src/capture/contracts';
import {
  Collector,
  type DiscoveredDomainQueue,
  type ProviderTabDriver,
  type QueueSink,
} from '../../src/discovery/collector';

function batch(count: number, offset = 0): CapturedBacklink[] {
  return Array.from({ length: count }, (_, index) => ({
    url: `https://blog-${index + offset}.example/article/`,
    sourceDomain: `blog-${index + offset}.example`,
    sourceType: 'ahrefs',
  }));
}

class MemoryQueue implements QueueSink {
  readonly rows: BacklinkQueueRow[] = [];

  async upsert(rows: BacklinkQueueRow[]): Promise<void> {
    const known = new Set(this.rows.map((row) => row.id));
    this.rows.push(...rows.filter((row) => !known.has(row.id)));
  }
}

describe('collection budgets', () => {
  it('stops accepting new rows at the configured row budget', async () => {
    const queue = new MemoryQueue();
    const collector = new Collector({
      queue,
      domains: null,
      providerTab: null,
      projectId: 'project-1',
      provider: 'ahrefs',
      instanceId: 'worker-a',
      maxRows: 200,
      maxPages: 10,
      clock: () => new Date('2026-07-29T00:00:00.000Z'),
    });

    await collector.acceptBatch(batch(120));
    await collector.acceptBatch(batch(120, 120));

    expect(queue.rows).toHaveLength(200);
    expect(collector.stats()).toEqual({ acceptedRows: 200, capturedPages: 2 });
    expect(collector.shouldContinue()).toBe(false);
  });
});

describe('recursive domain collection', () => {
  it('marks a claimed domain processed only after a captured batch', async () => {
    const domain: DiscoveredDomainRow = {
      id: 'domain-1',
      projectId: 'project-1',
      domain: 'player.example',
      sourceUrl: 'https://blog.example/article/',
      sourceProvider: 'ahrefs',
      status: 'claimed',
      skipReason: '',
      claimedBy: 'worker-a',
      leaseUntil: '2026-07-29T00:05:00.000Z',
      discoveredAt: '2026-07-29T00:00:00.000Z',
      updatedAt: '2026-07-29T00:00:00.000Z',
    };
    const domains: DiscoveredDomainQueue = {
      claimNext: vi.fn().mockResolvedValue(domain),
      complete: vi.fn().mockResolvedValue({ ...domain, status: 'processed' }),
    };
    const providerTab: ProviderTabDriver = {
      openDomain: vi.fn().mockResolvedValue({ ok: true }),
      clickNextPage: vi.fn().mockResolvedValue('done'),
    };
    const collector = new Collector({
      queue: new MemoryQueue(),
      domains,
      providerTab,
      projectId: 'project-1',
      provider: 'ahrefs',
      instanceId: 'worker-a',
      maxRows: 100,
      maxPages: 5,
      clock: () => new Date('2026-07-29T00:00:00.000Z'),
    });

    await expect(collector.processNextDiscoveredDomain()).resolves.toBe(true);
    expect(domains.complete).not.toHaveBeenCalled();

    await collector.acceptBatch(batch(1));

    expect(domains.complete).toHaveBeenCalledWith(
      'domain-1',
      'processed',
      '',
      new Date('2026-07-29T00:00:00.000Z'),
    );
  });
});

import type { BacklinkLibraryStore } from '../collection/contracts';
import type { BacklinkLibraryRecord } from '../collection/models';
import { stableId } from '../core/ids';
import type { BacklinkQueueRow } from '../core/models';
import { normalizeUrl } from '../core/normalize';
import type { QueueStore } from '../storage/contracts';

export function libraryRecordToQueueRow(
  record: BacklinkLibraryRecord,
  queueId: string,
  now: Date,
): BacklinkQueueRow {
  if (record.state !== 'eligible' || !record.linkPlacement) {
    throw new Error('只能加入符合条件的外链');
  }
  return {
    id: queueId,
    projectId: record.projectId,
    url: record.sourceUrl,
    sourceDomain: record.sourceDomain,
    sourceType: 'semrush',
    referrerUrl: '',
    pageType: 'blog_comment',
    status: 'pending',
    skipReason: '',
    claimedBy: '',
    leaseUntil: '',
    libraryRecordId: record.id,
    collectionTaskId: record.collectionTaskId,
    linkPlacement: record.linkPlacement,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}

export class PublishingHandoff {
  constructor(
    private readonly library: BacklinkLibraryStore,
    private readonly queue: Pick<QueueStore, 'list' | 'upsert'>,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async add(ids: string[], projectId: string): Promise<number> {
    const uniqueIds = [...new Set(ids)];
    const records = await Promise.all(
      uniqueIds.map((id) => this.library.get(id)),
    );
    if (records.some((record) => !record)) {
      throw new Error('找不到所选外链记录');
    }
    const selected = records as BacklinkLibraryRecord[];
    if (selected.some((record) => record.projectId !== projectId)) {
      throw new Error('外链记录不属于当前项目');
    }
    if (selected.some((record) => (
      record.state !== 'eligible' || !record.linkPlacement
    ))) {
      throw new Error('只能加入符合条件的外链');
    }

    const existingIds = new Set(
      (await this.queue.list()).map((row) => row.id),
    );
    const now = this.clock();
    const additions: BacklinkQueueRow[] = [];
    for (const record of selected) {
      const queueId = await stableId([
        record.projectId,
        normalizeUrl(record.sourceUrl),
      ]);
      if (existingIds.has(queueId)) continue;
      additions.push(libraryRecordToQueueRow(record, queueId, now));
      existingIds.add(queueId);
    }
    if (additions.length > 0) await this.queue.upsert(additions);
    return additions.length;
  }
}

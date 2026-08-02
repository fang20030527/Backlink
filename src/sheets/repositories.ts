import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
  QueueStatus,
} from '../core/models';
import type {
  BacklinkLibraryStore,
  CollectionTaskStore,
} from '../collection/contracts';
import type {
  BacklinkLibraryRecord,
  CollectionTask,
} from '../collection/models';
import { assertTransition } from '../workflow/transitions';
import type {
  DiscoveredDomainStore,
  PublishedLogStore,
  QueueStore,
  QueueTransitionPatch,
} from '../storage/contracts';
import {
  decodeDiscoveredDomain,
  decodeCollectionTask,
  decodeLibraryRow,
  decodeQueueRow,
  encodeDiscoveredDomain,
  encodeCollectionTask,
  encodeLibraryRow,
  encodePublishedLog,
  encodeQueueRow,
} from './codecs';
import type { SheetsApi } from './schema';

const QUEUE_SHEET = 'backlink_queue';
const QUEUE_WIDTH = 18;
const DEFAULT_LEASE_MS = 5 * 60 * 1_000;

function isLeaseExpired(row: BacklinkQueueRow, now: Date): boolean {
  if (!row.leaseUntil) return true;
  const leaseTime = Date.parse(row.leaseUntil);
  return Number.isNaN(leaseTime) || leaseTime <= now.getTime();
}

function isClaimable(row: BacklinkQueueRow, now: Date): boolean {
  if (row.status === 'pending') return true;
  return (
    (row.status === 'claimed' || row.status === 'processing')
    && isLeaseExpired(row, now)
  );
}

interface IndexedQueueRow {
  rowNumber: number;
  value: BacklinkQueueRow;
}

export class QueueRepository implements QueueStore {
  constructor(
    private readonly api: SheetsApi,
    private readonly spreadsheetId: string,
    private readonly leaseMs = DEFAULT_LEASE_MS,
  ) {}

  async upsert(rows: BacklinkQueueRow[]): Promise<void> {
    const existing = await this.readIndexed();
    const existingIds = new Set(existing.map((item) => item.value.id));
    const unique = new Map(rows.map((row) => [row.id, row]));

    for (const row of unique.values()) {
      if (!existingIds.has(row.id)) {
        await this.api.appendValues(
          this.spreadsheetId,
          `${QUEUE_SHEET}!A:R`,
          [encodeQueueRow(row)],
        );
        existingIds.add(row.id);
      }
    }
  }

  async list(): Promise<BacklinkQueueRow[]> {
    return (await this.readIndexed()).map(({ value }) => value);
  }

  async claimNext(
    instanceId: string,
    now: Date,
    projectId?: string,
  ): Promise<BacklinkQueueRow | null> {
    const candidate = (await this.readIndexed())
      .find((item) => (
        (!projectId || item.value.projectId === projectId)
        && isClaimable(item.value, now)
      ));
    if (!candidate) return null;

    const claimed: BacklinkQueueRow = {
      ...candidate.value,
      status: 'claimed',
      claimedBy: instanceId,
      leaseUntil: new Date(now.getTime() + this.leaseMs).toISOString(),
      updatedAt: now.toISOString(),
    };
    await this.writeRow(candidate.rowNumber, claimed);

    const confirmed = (await this.readIndexed())
      .find((item) => item.value.id === claimed.id)?.value;
    if (
      confirmed?.status !== 'claimed'
      || confirmed.claimedBy !== instanceId
      || confirmed.leaseUntil !== claimed.leaseUntil
    ) {
      return null;
    }
    return confirmed;
  }

  async transition(
    id: string,
    from: QueueStatus,
    to: QueueStatus,
    patch: QueueTransitionPatch,
    now = new Date(),
  ): Promise<BacklinkQueueRow> {
    assertTransition(from, to);
    const indexed = (await this.readIndexed()).find((item) => item.value.id === id);
    if (!indexed || indexed.value.status !== from) {
      throw new Error(`Queue row ${id} is not in expected state ${from}`);
    }
    const { expectedClaimedBy, ...storedPatch } = patch;
    if (expectedClaimedBy && indexed.value.claimedBy !== expectedClaimedBy) {
      throw new Error(`Queue row ${id} is owned by another worker`);
    }
    const next: BacklinkQueueRow = {
      ...indexed.value,
      ...storedPatch,
      status: to,
      updatedAt: now.toISOString(),
    };
    await this.writeRow(indexed.rowNumber, next);
    return next;
  }

  private async readIndexed(): Promise<IndexedQueueRow[]> {
    const rows = await this.api.readValues(
      this.spreadsheetId,
      `${QUEUE_SHEET}!A2:R`,
    );
    return rows.flatMap((cells, index) => (
      cells.length > 0 && cells[0]
        ? [{ rowNumber: index + 2, value: decodeQueueRow(cells) }]
        : []
    ));
  }

  private async writeRow(
    rowNumber: number,
    row: BacklinkQueueRow,
  ): Promise<void> {
    await this.api.writeValues(
      this.spreadsheetId,
      `${QUEUE_SHEET}!A${rowNumber}:R${rowNumber}`,
      [encodeQueueRow(row).slice(0, QUEUE_WIDTH)],
    );
  }
}

export class CollectionTaskRepository implements CollectionTaskStore {
  constructor(
    private readonly api: SheetsApi,
    private readonly spreadsheetId: string,
  ) {}

  async save(task: CollectionTask): Promise<void> {
    const indexed = (await this.readIndexed())
      .find(({ value }) => value.id === task.id);
    if (indexed) {
      await this.api.writeValues(
        this.spreadsheetId,
        `collection_tasks!A${indexed.rowNumber}:R${indexed.rowNumber}`,
        [encodeCollectionTask(task)],
      );
      return;
    }
    await this.api.appendValues(
      this.spreadsheetId,
      'collection_tasks!A:R',
      [encodeCollectionTask(task)],
    );
  }

  async get(id: string): Promise<CollectionTask | null> {
    return (await this.readIndexed())
      .find(({ value }) => value.id === id)?.value ?? null;
  }

  async list(projectId?: string): Promise<CollectionTask[]> {
    const rows = (await this.readIndexed()).map(({ value }) => value);
    return projectId
      ? rows.filter((row) => row.projectId === projectId)
      : rows;
  }

  async remove(id: string): Promise<void> {
    const indexed = (await this.readIndexed())
      .find(({ value }) => value.id === id);
    if (!indexed) throw new Error(`Collection task not found: ${id}`);
    await this.api.clearValues(
      this.spreadsheetId,
      `collection_tasks!A${indexed.rowNumber}:R${indexed.rowNumber}`,
    );
  }

  private async readIndexed(): Promise<Array<{
    rowNumber: number;
    value: CollectionTask;
  }>> {
    const rows = await this.api.readValues(
      this.spreadsheetId,
      'collection_tasks!A2:R',
    );
    return rows.flatMap((cells, index) => (
      cells.length > 0 && cells[0]
        ? [{
          rowNumber: index + 2,
          value: decodeCollectionTask(cells, index + 2),
        }]
        : []
    ));
  }
}

export class BacklinkLibraryRepository implements BacklinkLibraryStore {
  constructor(
    private readonly api: SheetsApi,
    private readonly spreadsheetId: string,
  ) {}

  async upsert(rows: BacklinkLibraryRecord[]): Promise<void> {
    const indexed = await this.readIndexed();
    const rowNumbers = new Map(
      indexed.map(({ rowNumber, value }) => [value.id, rowNumber]),
    );
    const unique = new Map(rows.map((row) => [row.id, row]));
    for (const row of unique.values()) {
      const rowNumber = rowNumbers.get(row.id);
      if (rowNumber) {
        await this.api.writeValues(
          this.spreadsheetId,
          `backlink_library!A${rowNumber}:X${rowNumber}`,
          [encodeLibraryRow(row)],
        );
      } else {
        await this.api.appendValues(
          this.spreadsheetId,
          'backlink_library!A:X',
          [encodeLibraryRow(row)],
        );
      }
    }
  }

  async get(id: string): Promise<BacklinkLibraryRecord | null> {
    return (await this.readIndexed())
      .find(({ value }) => value.id === id)?.value ?? null;
  }

  async list(projectId?: string): Promise<BacklinkLibraryRecord[]> {
    const rows = (await this.readIndexed()).map(({ value }) => value);
    return projectId
      ? rows.filter((row) => row.projectId === projectId)
      : rows;
  }

  private async readIndexed(): Promise<Array<{
    rowNumber: number;
    value: BacklinkLibraryRecord;
  }>> {
    const rows = await this.api.readValues(
      this.spreadsheetId,
      'backlink_library!A2:X',
    );
    return rows.flatMap((cells, index) => (
      cells.length > 0 && cells[0]
        ? [{
          rowNumber: index + 2,
          value: decodeLibraryRow(cells, index + 2),
        }]
        : []
    ));
  }
}

export class PublishedLogRepository implements PublishedLogStore {
  constructor(
    private readonly api: SheetsApi,
    private readonly spreadsheetId: string,
  ) {}

  async append(row: PublishedLogRow): Promise<void> {
    const existing = await this.api.readValues(
      this.spreadsheetId,
      'published_log!A2:A',
    );
    if (existing.some((cells) => cells[0] === row.id)) return;
    await this.api.appendValues(
      this.spreadsheetId,
      'published_log!A:I',
      [encodePublishedLog(row)],
    );
  }
}

export class DiscoveredDomainRepository implements DiscoveredDomainStore {
  constructor(
    private readonly api: SheetsApi,
    private readonly spreadsheetId: string,
    private readonly leaseMs = DEFAULT_LEASE_MS,
  ) {}

  async upsert(rows: DiscoveredDomainRow[]): Promise<void> {
    const existing = await this.readIndexed();
    const existingIds = new Set(existing.map((item) => item.value.id));
    const unique = new Map(rows.map((row) => [row.id, row]));

    for (const row of unique.values()) {
      if (!existingIds.has(row.id)) {
        await this.api.appendValues(
          this.spreadsheetId,
          'discovered_domains!A:K',
          [encodeDiscoveredDomain(row)],
        );
        existingIds.add(row.id);
      }
    }
  }

  async claimNext(
    instanceId: string,
    now: Date,
  ): Promise<DiscoveredDomainRow | null> {
    const candidate = (await this.readIndexed()).find(({ value }) => (
      value.status === 'new'
      || (
        value.status === 'claimed'
        && (
          !value.leaseUntil
          || Date.parse(value.leaseUntil) <= now.getTime()
        )
      )
    ));
    if (!candidate) return null;

    const claimed: DiscoveredDomainRow = {
      ...candidate.value,
      status: 'claimed',
      claimedBy: instanceId,
      leaseUntil: new Date(now.getTime() + this.leaseMs).toISOString(),
      updatedAt: now.toISOString(),
    };
    await this.writeRow(candidate.rowNumber, claimed);

    const confirmed = (await this.readIndexed())
      .find(({ value }) => value.id === claimed.id)?.value;
    if (
      confirmed?.status !== 'claimed'
      || confirmed.claimedBy !== instanceId
      || confirmed.leaseUntil !== claimed.leaseUntil
    ) {
      return null;
    }
    return confirmed;
  }

  async complete(
    id: string,
    status: 'processed' | 'skipped',
    skipReason = '',
    now = new Date(),
  ): Promise<DiscoveredDomainRow> {
    const indexed = (await this.readIndexed()).find(({ value }) => value.id === id);
    if (!indexed || indexed.value.status !== 'claimed') {
      throw new Error(`Discovered domain ${id} is not claimed`);
    }
    const next: DiscoveredDomainRow = {
      ...indexed.value,
      status,
      skipReason,
      updatedAt: now.toISOString(),
    };
    await this.writeRow(indexed.rowNumber, next);
    return next;
  }

  private async readIndexed(): Promise<Array<{
    rowNumber: number;
    value: DiscoveredDomainRow;
  }>> {
    const rows = await this.api.readValues(
      this.spreadsheetId,
      'discovered_domains!A2:K',
    );
    return rows.flatMap((cells, index) => (
      cells.length > 0 && cells[0]
        ? [{
          rowNumber: index + 2,
          value: decodeDiscoveredDomain(cells),
        }]
        : []
    ));
  }

  private async writeRow(
    rowNumber: number,
    row: DiscoveredDomainRow,
  ): Promise<void> {
    await this.api.writeValues(
      this.spreadsheetId,
      `discovered_domains!A${rowNumber}:K${rowNumber}`,
      [encodeDiscoveredDomain(row)],
    );
  }
}

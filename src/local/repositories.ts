import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
  QueueStatus,
} from '../core/models';
import type {
  DiscoveredDomainStore,
  PublishedLogStore,
  QueueStore,
  QueueTransitionPatch,
  WorkflowStores,
} from '../storage/contracts';
import { assertTransition } from '../workflow/transitions';
import {
  LOCAL_STORE_NAMES,
  LocalDatabase,
  requestResult,
  transactionComplete,
  validateRows,
} from './database';

const DEFAULT_LEASE_MS = 5 * 60 * 1_000;

async function transact<T>(
  localDatabase: LocalDatabase,
  storeName: string,
  mode: IDBTransactionMode,
  operation: (
    store: IDBObjectStore,
    transaction: IDBTransaction,
  ) => Promise<T>,
): Promise<T> {
  const database = await localDatabase.open();
  const transaction = database.transaction(storeName, mode);
  const done = transactionComplete(transaction);
  try {
    const result = await operation(
      transaction.objectStore(storeName),
      transaction,
    );
    await done;
    return result;
  } catch (reason) {
    try {
      transaction.abort();
    } catch {
      // The request may already have aborted the transaction.
    }
    await done.catch(() => undefined);
    throw reason;
  }
}

function isLeaseExpired(leaseUntil: string, now: Date): boolean {
  if (!leaseUntil) return true;
  const leaseTime = Date.parse(leaseUntil);
  return Number.isNaN(leaseTime) || leaseTime <= now.getTime();
}

function isQueueClaimable(row: BacklinkQueueRow, now: Date): boolean {
  if (row.status === 'pending') return true;
  return (
    (row.status === 'claimed' || row.status === 'processing')
    && isLeaseExpired(row.leaseUntil, now)
  );
}

function validateRow<T extends { id: string }>(
  storeName: string,
  value: unknown,
): T {
  return validateRows<T>(storeName, [value])[0]!;
}

export class LocalQueueRepository implements QueueStore {
  constructor(
    private readonly database: LocalDatabase,
    private readonly leaseMs = DEFAULT_LEASE_MS,
  ) {}

  async upsert(rows: BacklinkQueueRow[]): Promise<void> {
    const unique = new Map(rows.map((row) => [row.id, row]));
    await transact(
      this.database,
      LOCAL_STORE_NAMES.queue,
      'readwrite',
      async (store) => {
        for (const row of unique.values()) {
          const existing = await requestResult<unknown>(store.get(row.id));
          if (existing === undefined) store.add(row);
        }
      },
    );
  }

  async list(): Promise<BacklinkQueueRow[]> {
    return transact(
      this.database,
      LOCAL_STORE_NAMES.queue,
      'readonly',
      async (store) => validateRows<BacklinkQueueRow>(
        LOCAL_STORE_NAMES.queue,
        await requestResult<unknown[]>(store.getAll()),
      ),
    );
  }

  async claimNext(
    instanceId: string,
    now: Date,
  ): Promise<BacklinkQueueRow | null> {
    return transact(
      this.database,
      LOCAL_STORE_NAMES.queue,
      'readwrite',
      async (store) => {
        const rows = validateRows<BacklinkQueueRow>(
          LOCAL_STORE_NAMES.queue,
          await requestResult<unknown[]>(store.getAll()),
        );
        const candidate = rows.find((row) => isQueueClaimable(row, now));
        if (!candidate) return null;
        const claimed: BacklinkQueueRow = {
          ...candidate,
          status: 'claimed',
          claimedBy: instanceId,
          leaseUntil: new Date(
            now.getTime() + this.leaseMs,
          ).toISOString(),
          updatedAt: now.toISOString(),
        };
        store.put(claimed);
        return claimed;
      },
    );
  }

  async transition(
    id: string,
    from: QueueStatus,
    to: QueueStatus,
    patch: QueueTransitionPatch,
    now = new Date(),
  ): Promise<BacklinkQueueRow> {
    assertTransition(from, to);
    return transact(
      this.database,
      LOCAL_STORE_NAMES.queue,
      'readwrite',
      async (store) => {
        const raw = await requestResult<unknown>(store.get(id));
        if (raw === undefined) {
          throw new Error(`Queue row ${id} was not found`);
        }
        const current = validateRow<BacklinkQueueRow>(
          LOCAL_STORE_NAMES.queue,
          raw,
        );
        if (current.status !== from) {
          throw new Error(
            `Queue row ${id} is not in expected state ${from}`,
          );
        }
        const next: BacklinkQueueRow = {
          ...current,
          ...patch,
          status: to,
          updatedAt: now.toISOString(),
        };
        store.put(next);
        return next;
      },
    );
  }
}

export class LocalPublishedLogRepository implements PublishedLogStore {
  constructor(private readonly database: LocalDatabase) {}

  async append(row: PublishedLogRow): Promise<void> {
    await transact(
      this.database,
      LOCAL_STORE_NAMES.published,
      'readwrite',
      async (store) => {
        store.add(row);
      },
    );
  }
}

export class LocalDiscoveredDomainRepository
implements DiscoveredDomainStore {
  constructor(
    private readonly database: LocalDatabase,
    private readonly leaseMs = DEFAULT_LEASE_MS,
  ) {}

  async upsert(rows: DiscoveredDomainRow[]): Promise<void> {
    const unique = new Map(rows.map((row) => [row.id, row]));
    await transact(
      this.database,
      LOCAL_STORE_NAMES.domains,
      'readwrite',
      async (store) => {
        for (const row of unique.values()) {
          const existing = await requestResult<unknown>(store.get(row.id));
          if (existing === undefined) store.add(row);
        }
      },
    );
  }

  async claimNext(
    instanceId: string,
    now: Date,
  ): Promise<DiscoveredDomainRow | null> {
    return transact(
      this.database,
      LOCAL_STORE_NAMES.domains,
      'readwrite',
      async (store) => {
        const rows = validateRows<DiscoveredDomainRow>(
          LOCAL_STORE_NAMES.domains,
          await requestResult<unknown[]>(store.getAll()),
        );
        const candidate = rows.find(({ status, leaseUntil }) => (
          status === 'new'
          || (status === 'claimed' && isLeaseExpired(leaseUntil, now))
        ));
        if (!candidate) return null;
        const claimed: DiscoveredDomainRow = {
          ...candidate,
          status: 'claimed',
          claimedBy: instanceId,
          leaseUntil: new Date(
            now.getTime() + this.leaseMs,
          ).toISOString(),
          updatedAt: now.toISOString(),
        };
        store.put(claimed);
        return claimed;
      },
    );
  }

  async complete(
    id: string,
    status: 'processed' | 'skipped',
    skipReason = '',
    now = new Date(),
  ): Promise<DiscoveredDomainRow> {
    return transact(
      this.database,
      LOCAL_STORE_NAMES.domains,
      'readwrite',
      async (store) => {
        const raw = await requestResult<unknown>(store.get(id));
        if (raw === undefined) {
          throw new Error(`Discovered domain ${id} was not found`);
        }
        const current = validateRow<DiscoveredDomainRow>(
          LOCAL_STORE_NAMES.domains,
          raw,
        );
        if (current.status !== 'claimed') {
          throw new Error(`Discovered domain ${id} is not claimed`);
        }
        const next: DiscoveredDomainRow = {
          ...current,
          status,
          skipReason,
          updatedAt: now.toISOString(),
        };
        store.put(next);
        return next;
      },
    );
  }
}

export function createLocalWorkflowStores(
  database: LocalDatabase,
): WorkflowStores {
  return {
    queue: new LocalQueueRepository(database),
    logs: new LocalPublishedLogRepository(database),
    domains: new LocalDiscoveredDomainRepository(database),
  };
}

import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
} from '../core/models';
import type {
  BacklinkLibraryRecord,
  CollectionTask,
} from '../collection/models';

export const LOCAL_DATABASE_NAME = 'blog-comment-backlink-workflow';
export const LOCAL_DATABASE_VERSION = 2;
export const LOCAL_STORE_NAMES = {
  queue: 'backlink_queue',
  published: 'published_log',
  domains: 'discovered_domains',
  collectionTasks: 'collection_tasks',
  library: 'backlink_library',
} as const;

export interface LocalDataSnapshot {
  queue: BacklinkQueueRow[];
  published: PublishedLogRow[];
  domains: DiscoveredDomainRow[];
  collectionTasks: CollectionTask[];
  library: BacklinkLibraryRecord[];
}

export interface LocalDataSummary {
  queue: number;
  published: number;
  domains: number;
  collectionTasks: number;
  library: number;
}

export function normalizeLocalQueueRow(
  row: BacklinkQueueRow,
): BacklinkQueueRow {
  return {
    ...row,
    libraryRecordId: row.libraryRecordId ?? '',
    collectionTaskId: row.collectionTaskId ?? '',
    linkPlacement: row.linkPlacement ?? '',
    submissionAttemptId: row.submissionAttemptId ?? '',
    submissionStartedAt: row.submissionStartedAt ?? '',
  };
}

function localStorageError(
  error: DOMException | null,
  fallback: string,
): Error {
  return error?.name === 'QuotaExceededError'
    ? new Error('本地存储空间不足，请导出备份后清理浏览器空间')
    : new Error(fallback);
}

export function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(localStorageError(
      request.error,
      '本地数据请求失败',
    ));
  });
}

export function transactionComplete(
  transaction: IDBTransaction,
): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(localStorageError(
      transaction.error,
      '本地数据事务已回滚',
    ));
    transaction.onerror = () => reject(localStorageError(
      transaction.error,
      '本地数据事务失败',
    ));
  });
}

export function validateRows<T extends { id: string }>(
  storeName: string,
  rows: unknown[],
): T[] {
  for (const row of rows) {
    if (
      !row
      || typeof row !== 'object'
      || !('id' in row)
      || typeof row.id !== 'string'
      || row.id.length === 0
    ) {
      throw new Error(`本地数据包含无法识别的记录：${storeName}`);
    }
  }
  return rows as T[];
}

export class LocalDatabase {
  private databasePromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly factory: IDBFactory = indexedDB) {}

  open(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise;
    this.databasePromise = new Promise((resolve, reject) => {
      const request = this.factory.open(
        LOCAL_DATABASE_NAME,
        LOCAL_DATABASE_VERSION,
      );
      request.onupgradeneeded = () => {
        const database = request.result;
        for (const name of Object.values(LOCAL_STORE_NAMES)) {
          if (!database.objectStoreNames.contains(name)) {
            database.createObjectStore(name, { keyPath: 'id' });
          }
        }
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => {
        this.databasePromise = null;
        reject(localStorageError(
          request.error,
          '本地数据存储不可用',
        ));
      };
      request.onblocked = () => {
        this.databasePromise = null;
        reject(new Error(
          '本地数据库升级被其他插件页面阻止，请关闭后重试',
        ));
      };
    });
    return this.databasePromise;
  }

  async verify(): Promise<void> {
    const database = await this.open();
    const transaction = database.transaction(
      LOCAL_STORE_NAMES.queue,
      'readwrite',
    );
    const done = transactionComplete(transaction);
    const store = transaction.objectStore(LOCAL_STORE_NAMES.queue);
    store.put({ id: '__storage_probe__' });
    store.delete('__storage_probe__');
    await done;
  }

  async snapshot(): Promise<LocalDataSnapshot> {
    const database = await this.open();
    const transaction = database.transaction(
      Object.values(LOCAL_STORE_NAMES),
      'readonly',
    );
    const done = transactionComplete(transaction);
    const queue = requestResult<unknown[]>(
      transaction.objectStore(LOCAL_STORE_NAMES.queue).getAll(),
    );
    const published = requestResult<unknown[]>(
      transaction.objectStore(LOCAL_STORE_NAMES.published).getAll(),
    );
    const domains = requestResult<unknown[]>(
      transaction.objectStore(LOCAL_STORE_NAMES.domains).getAll(),
    );
    const collectionTasks = requestResult<unknown[]>(
      transaction.objectStore(LOCAL_STORE_NAMES.collectionTasks).getAll(),
    );
    const library = requestResult<unknown[]>(
      transaction.objectStore(LOCAL_STORE_NAMES.library).getAll(),
    );
    const snapshot = {
      queue: validateRows<BacklinkQueueRow>(
        LOCAL_STORE_NAMES.queue,
        await queue,
      ).map(normalizeLocalQueueRow),
      published: validateRows<PublishedLogRow>(
        LOCAL_STORE_NAMES.published,
        await published,
      ),
      domains: validateRows<DiscoveredDomainRow>(
        LOCAL_STORE_NAMES.domains,
        await domains,
      ),
      collectionTasks: validateRows<CollectionTask>(
        LOCAL_STORE_NAMES.collectionTasks,
        await collectionTasks,
      ),
      library: validateRows<BacklinkLibraryRecord>(
        LOCAL_STORE_NAMES.library,
        await library,
      ),
    };
    await done;
    return snapshot;
  }

  async summary(): Promise<LocalDataSummary> {
    const database = await this.open();
    const transaction = database.transaction(
      Object.values(LOCAL_STORE_NAMES),
      'readonly',
    );
    const done = transactionComplete(transaction);
    const [
      queue,
      published,
      domains,
      collectionTasks,
      library,
    ] = await Promise.all([
      requestResult(transaction.objectStore(LOCAL_STORE_NAMES.queue).count()),
      requestResult(
        transaction.objectStore(LOCAL_STORE_NAMES.published).count(),
      ),
      requestResult(transaction.objectStore(LOCAL_STORE_NAMES.domains).count()),
      requestResult(
        transaction.objectStore(LOCAL_STORE_NAMES.collectionTasks).count(),
      ),
      requestResult(transaction.objectStore(LOCAL_STORE_NAMES.library).count()),
    ]);
    await done;
    return {
      queue,
      published,
      domains,
      collectionTasks,
      library,
    };
  }
}

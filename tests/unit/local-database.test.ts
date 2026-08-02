import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import {
  LOCAL_STORE_NAMES,
  LocalDatabase,
  transactionComplete,
} from '../../src/local/database';

describe('LocalDatabase summary', () => {
  it('counts every store without loading its rows', async () => {
    const database = new LocalDatabase(new IDBFactory());
    const connection = await database.open();
    const write = connection.transaction(
      Object.values(LOCAL_STORE_NAMES),
      'readwrite',
    );
    for (const name of Object.values(LOCAL_STORE_NAMES)) {
      write.objectStore(name).put({ id: `${name}-1` });
    }
    await transactionComplete(write);

    const probe = connection.transaction(
      LOCAL_STORE_NAMES.queue,
      'readonly',
    ).objectStore(LOCAL_STORE_NAMES.queue);
    const getAll = vi.spyOn(Object.getPrototypeOf(probe), 'getAll');

    await expect(database.summary()).resolves.toEqual({
      queue: 1,
      published: 1,
      domains: 1,
      collectionTasks: 1,
      library: 1,
    });
    expect(getAll).not.toHaveBeenCalled();
  });
});

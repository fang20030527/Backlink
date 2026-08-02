import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { LocalDatabase } from '../../src/local/database';
import {
  RuntimeWorkflowStoreProvider,
} from '../../src/platform/workflow-store-provider';
import { DEFAULT_APP_SETTINGS } from '../../src/platform/settings';
import type { SheetsApi } from '../../src/sheets/schema';
import {
  BacklinkLibraryRepository,
  CollectionTaskRepository,
} from '../../src/sheets/repositories';

function googleApi(): SheetsApi {
  return {
    getSpreadsheet: vi.fn(),
    addSheet: vi.fn(),
    readValues: vi.fn(),
    writeValues: vi.fn(),
    appendValues: vi.fn(),
    clearValues: vi.fn(),
    setDeveloperMetadata: vi.fn(),
  };
}

describe('workflow store provider', () => {
  it('opens local stores without touching Google', async () => {
    const api = googleApi();
    const provider = new RuntimeWorkflowStoreProvider(
      api,
      new LocalDatabase(new IDBFactory()),
    );

    const resolved = await provider.forSettings({
      ...DEFAULT_APP_SETTINGS,
      storageMode: 'local',
    });

    expect(resolved.key).toBe('local');
    expect(api.getSpreadsheet).not.toHaveBeenCalled();
    expect(api.readValues).not.toHaveBeenCalled();
    await expect(resolved.stores.queue.list()).resolves.toEqual([]);
    await expect(resolved.stores.collectionTasks.list()).resolves.toEqual([]);
    await expect(resolved.stores.library.list()).resolves.toEqual([]);
  });

  it('requires Google configuration only in Google mode', async () => {
    const provider = new RuntimeWorkflowStoreProvider(
      googleApi(),
      new LocalDatabase(new IDBFactory()),
    );

    await expect(provider.forSettings({
      ...DEFAULT_APP_SETTINGS,
      storageMode: 'google',
      googleConnected: false,
      spreadsheetId: '',
    })).rejects.toThrow('storage_context_unavailable');
  });


  it('resolves a persisted local store after active settings switch to Google', async () => {
    const api = googleApi();
    const provider = new RuntimeWorkflowStoreProvider(
      api,
      new LocalDatabase(new IDBFactory()),
    );

    const resolved = await provider.forRef({ mode: 'local' });

    expect(resolved.key).toBe('local');
    expect(resolved.ref).toEqual({ mode: 'local' });
    expect(api.readValues).not.toHaveBeenCalled();
  });

  it('resolves the exact persisted Google spreadsheet without falling back', async () => {
    const api = googleApi();
    vi.mocked(api.readValues).mockResolvedValue([]);
    const provider = new RuntimeWorkflowStoreProvider(
      api,
      new LocalDatabase(new IDBFactory()),
    );

    const resolved = await provider.forRef({
      mode: 'google',
      spreadsheetId: ' original-sheet ',
    });

    expect(resolved.key).toBe('google:original-sheet');
    await resolved.stores.queue.list();
    expect(api.readValues).toHaveBeenCalledWith(
      'original-sheet',
      'backlink_queue!A2:R',
    );
  });

  it('returns Google repositories for the configured spreadsheet', async () => {
    const api = googleApi();
    vi.mocked(api.readValues).mockResolvedValue([]);
    const provider = new RuntimeWorkflowStoreProvider(
      api,
      new LocalDatabase(new IDBFactory()),
    );

    const resolved = await provider.forSettings({
      ...DEFAULT_APP_SETTINGS,
      storageMode: 'google',
      googleConnected: true,
      spreadsheetId: ' sheet-1 ',
    });

    expect(resolved.key).toBe('google:sheet-1');
    expect(resolved.stores.collectionTasks)
      .toBeInstanceOf(CollectionTaskRepository);
    expect(resolved.stores.library)
      .toBeInstanceOf(BacklinkLibraryRepository);
    await expect(resolved.stores.queue.list()).resolves.toEqual([]);
    expect(api.readValues).toHaveBeenCalledWith(
      'sheet-1',
      'backlink_queue!A2:R',
    );
  });
});

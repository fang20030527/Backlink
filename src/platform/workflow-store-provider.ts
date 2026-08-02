import type { LocalDatabase } from '../local/database';
import { createLocalWorkflowStores } from '../local/repositories';
import {
  BacklinkLibraryRepository,
  CollectionTaskRepository,
  DiscoveredDomainRepository,
  PublishedLogRepository,
  QueueRepository,
} from '../sheets/repositories';
import type { SheetsApi } from '../sheets/schema';
import type {
  ResolvedWorkflowStores,
  StoreRef,
  WorkflowStoreProvider,
} from '../storage/contracts';
import type { AppSettings } from './settings';

export class RuntimeWorkflowStoreProvider implements WorkflowStoreProvider {
  constructor(
    private readonly googleApi: SheetsApi,
    private readonly localDatabase: LocalDatabase,
  ) {}

  async forSettings(
    settings: AppSettings,
  ): Promise<ResolvedWorkflowStores> {
    if (settings.storageMode === 'local') {
      return this.forRef({ mode: 'local' });
    }
    const spreadsheetId = settings.spreadsheetId.trim();
    if (!settings.googleConnected || !spreadsheetId) {
      throw new Error('storage_context_unavailable');
    }
    return this.forRef({ mode: 'google', spreadsheetId });
  }

  async forRef(ref: StoreRef): Promise<ResolvedWorkflowStores> {
    if (ref.mode === 'local') {
      await this.localDatabase.verify();
      return {
        key: 'local',
        ref: { mode: 'local' },
        stores: createLocalWorkflowStores(this.localDatabase),
      };
    }
    const spreadsheetId = ref.spreadsheetId.trim();
    if (!spreadsheetId) throw new Error('storage_context_unavailable');
    return {
      key: `google:${spreadsheetId}`,
      ref: { mode: 'google', spreadsheetId },
      stores: {
        queue: new QueueRepository(this.googleApi, spreadsheetId),
        logs: new PublishedLogRepository(this.googleApi, spreadsheetId),
        domains: new DiscoveredDomainRepository(this.googleApi, spreadsheetId),
        collectionTasks: new CollectionTaskRepository(
          this.googleApi,
          spreadsheetId,
        ),
        library: new BacklinkLibraryRepository(this.googleApi, spreadsheetId),
      },
    };
  }
}

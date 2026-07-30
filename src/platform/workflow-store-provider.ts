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
      await this.localDatabase.verify();
      return {
        key: 'local',
        stores: createLocalWorkflowStores(this.localDatabase),
      };
    }

    const spreadsheetId = settings.spreadsheetId.trim();
    if (!settings.googleConnected || !spreadsheetId) {
      throw new Error('请先连接 Google 并设置 Spreadsheet ID');
    }
    return {
      key: `google:${spreadsheetId}`,
      stores: {
        queue: new QueueRepository(this.googleApi, spreadsheetId),
        logs: new PublishedLogRepository(this.googleApi, spreadsheetId),
        domains: new DiscoveredDomainRepository(
          this.googleApi,
          spreadsheetId,
        ),
        collectionTasks: new CollectionTaskRepository(
          this.googleApi,
          spreadsheetId,
        ),
        library: new BacklinkLibraryRepository(
          this.googleApi,
          spreadsheetId,
        ),
      },
    };
  }
}

import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
  QueueStatus,
} from '../core/models';
import type { AppSettings } from '../platform/settings';
import type {
  BacklinkLibraryStore,
  CollectionTaskStore,
} from '../collection/contracts';

export type StoreRef =
  | { mode: 'local' }
  | { mode: 'google'; spreadsheetId: string };

export interface QueueTransitionPatch extends Partial<Pick<
  BacklinkQueueRow,
  | 'skipReason'
  | 'claimedBy'
  | 'leaseUntil'
  | 'submissionAttemptId'
  | 'submissionStartedAt'
>> {
  /** Optimistic owner guard; this field is never persisted. */
  expectedClaimedBy?: string;
}

export interface QueueStore {
  upsert(rows: BacklinkQueueRow[]): Promise<void>;
  list(): Promise<BacklinkQueueRow[]>;
  claimNext(
    instanceId: string,
    now: Date,
    projectId?: string,
  ): Promise<BacklinkQueueRow | null>;
  transition(
    id: string,
    from: QueueStatus,
    to: QueueStatus,
    patch: QueueTransitionPatch,
    now?: Date,
  ): Promise<BacklinkQueueRow>;
}

export interface PublishedLogStore {
  append(row: PublishedLogRow): Promise<void>;
}

export interface DiscoveredDomainStore {
  upsert(rows: DiscoveredDomainRow[]): Promise<void>;
  claimNext(
    instanceId: string,
    now: Date,
  ): Promise<DiscoveredDomainRow | null>;
  complete(
    id: string,
    status: 'processed' | 'skipped',
    skipReason?: string,
    now?: Date,
  ): Promise<DiscoveredDomainRow>;
}

export interface WorkflowStores {
  queue: QueueStore;
  logs: PublishedLogStore;
  domains: DiscoveredDomainStore;
  collectionTasks: CollectionTaskStore;
  library: BacklinkLibraryStore;
}

export interface ResolvedWorkflowStores {
  key: string;
  ref: StoreRef;
  stores: WorkflowStores;
}

export interface WorkflowStoreProvider {
  forSettings(settings: AppSettings): Promise<ResolvedWorkflowStores>;
  forRef(ref: StoreRef): Promise<ResolvedWorkflowStores>;
}

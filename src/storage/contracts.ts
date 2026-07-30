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

export type QueueTransitionPatch = Partial<Pick<
  BacklinkQueueRow,
  'skipReason' | 'claimedBy' | 'leaseUntil'
>>;

export interface QueueStore {
  upsert(rows: BacklinkQueueRow[]): Promise<void>;
  list(): Promise<BacklinkQueueRow[]>;
  claimNext(
    instanceId: string,
    now: Date,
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
  stores: WorkflowStores;
}

export interface WorkflowStoreProvider {
  forSettings(settings: AppSettings): Promise<ResolvedWorkflowStores>;
}

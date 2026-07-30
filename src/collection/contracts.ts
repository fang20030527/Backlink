import type {
  BacklinkLibraryRecord,
  CollectionTask,
} from './models';

export interface CollectionTaskStore {
  save(task: CollectionTask): Promise<void>;
  get(id: string): Promise<CollectionTask | null>;
  list(projectId?: string): Promise<CollectionTask[]>;
}

export interface BacklinkLibraryStore {
  upsert(rows: BacklinkLibraryRecord[]): Promise<void>;
  get(id: string): Promise<BacklinkLibraryRecord | null>;
  list(projectId?: string): Promise<BacklinkLibraryRecord[]>;
}

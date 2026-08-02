import type { BacklinkLibraryRecord, CollectionTask } from '../collection/models';
import { normalizeTargetDomains } from '../collection/target-domains';
import type { CollectionService } from '../collection/service';
import type { MirrorTabDriver } from '../collection/contracts';
import type { MirrorLocatorKind } from './mirror-locators';
import {
  pageRows,
  type PageQuery,
  type PagedResult,
} from '../ui/paging';

export interface CreateCollectionRequest {
  projectId: string;
  targetDomainsText: string;
  maxRows: number;
  maxPages: number;
}

export interface MirrorTabSummary {
  tabId: number;
  origin: string;
  title: string;
}

export interface CollectionSnapshot {
  running: boolean;
  tasks: CollectionTask[];
  selectedTab: MirrorTabSummary | null;
  locatorHealth: {
    origin: string;
    search: boolean;
    submit: boolean;
    next: boolean;
  } | null;
}

export interface LibrarySnapshot {
  records: BacklinkLibraryRecord[];
  defaultState: 'eligible';
}

export interface LibraryPageQuery extends PageQuery {
  taskId: string;
  state: string;
  targetDomain: string;
  filterReason: string;
}

export interface LibraryPageResult
extends PagedResult<BacklinkLibraryRecord> {
  targetDomains: string[];
  filterReasons: string[];
}

export class CollectionController {
  private selectedTab: MirrorTabSummary | null = null;

  constructor(private readonly options: {
    collection: CollectionService;
    mirror: MirrorTabDriver;
  }) {}

  async createCollection(input: CreateCollectionRequest): Promise<string> {
    const task = await this.options.collection.create({
      projectId: input.projectId,
      targetDomains: normalizeTargetDomains(input.targetDomainsText),
      maxRows: input.maxRows,
      maxPages: input.maxPages,
    });
    return task.id;
  }

  async selectMirrorTab(tabId: number): Promise<MirrorTabSummary> {
    const selected = await this.options.mirror.select(tabId);
    this.selectedTab = selected;
    return selected;
  }

  startCollection(taskId: string, tabId: number): Promise<void> {
    return this.options.collection.start(taskId, tabId);
  }

  pauseCollection(taskId: string): Promise<void> {
    return this.options.collection.pause(taskId);
  }

  resumeCollection(taskId: string, tabId?: number): Promise<void> {
    return this.options.collection.resume(taskId, tabId);
  }

  stopCollection(taskId: string): Promise<void> {
    return this.options.collection.stop(taskId);
  }

  deleteCollection(taskId: string): Promise<void> {
    return this.options.collection.delete(taskId);
  }

  wakeCollection(): Promise<void> {
    return this.options.collection.wake();
  }

  pickMirrorLocator(
    tabId: number,
    kind: MirrorLocatorKind,
  ): Promise<void> {
    return this.options.mirror.pickLocator(tabId, kind);
  }

  async snapshot(
    projectId: string,
    running: boolean,
  ): Promise<CollectionSnapshot> {
    const tasks = projectId
      ? await this.options.collection.list(projectId)
      : [];
    return {
      running,
      tasks: [...tasks].sort((left, right) => (
        right.createdAt.localeCompare(left.createdAt)
        || right.id.localeCompare(left.id)
      )),
      selectedTab: this.selectedTab,
      locatorHealth: this.selectedTab
        ? await this.locatorHealth(this.selectedTab.origin)
        : null,
    };
  }

  async librarySnapshot(projectId: string): Promise<LibrarySnapshot> {
    return {
      records: projectId
        ? await this.options.collection.libraryRecords(projectId)
        : [],
      defaultState: 'eligible',
    };
  }

  async libraryPage(
    projectId: string,
    query: LibraryPageQuery,
  ): Promise<LibraryPageResult> {
    const all = projectId
      ? await this.options.collection.libraryRecords(projectId)
      : [];
    const filtered = all.filter((record) => (
      (!query.taskId || record.collectionTaskId === query.taskId)
      && (!query.state || record.state === query.state)
      && (!query.targetDomain || record.targetDomain === query.targetDomain)
      && (!query.filterReason || record.filterReason === query.filterReason)
    ));
    return {
      ...pageRows(filtered, query),
      targetDomains: [...new Set(all.map(
        ({ targetDomain }) => targetDomain,
      ))].sort((left, right) => left.localeCompare(right)),
      filterReasons: [...new Set(all.map(
        ({ filterReason }) => filterReason,
      ).filter(Boolean))].sort((left, right) => left.localeCompare(right)),
    };
  }

  probeItems(taskId: string): Promise<Array<{ sourceUrl: string }>> {
    return this.options.collection.probeItems(taskId);
  }

  async libraryItems(
    ids: string[],
  ): Promise<Array<{ id: string; sourceUrl: string }>> {
    return (await this.options.collection.libraryRecordsByIds(ids)).map(
      ({ id, sourceUrl }) => ({ id, sourceUrl }),
    );
  }

  reprobeLibraryRecords(ids: string[]): Promise<number> {
    return this.options.collection.reprobeLibraryRecords(ids);
  }

  resetMirrorProfile(origin: string): Promise<void> {
    return this.options.mirror.resetProfile(origin);
  }

  private async locatorHealth(origin: string): Promise<NonNullable<
    CollectionSnapshot['locatorHealth']
  >> {
    const profile = await this.options.mirror.profile(origin);
    return {
      origin,
      search: Boolean(profile?.searchInputLocator),
      submit: Boolean(profile?.submitLocator),
      next: Boolean(profile?.nextPageLocator),
    };
  }
}

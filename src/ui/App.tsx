import { useCallback, useEffect, useState } from 'react';
import { EXTENSION_BUILD_ID } from '../core/build';
import type {
  PublishingWorkbenchSnapshot,
} from '../platform/publishing-workbench-controller';
import {
  createRuntimeUiApi,
  type UiApi,
  type UiOverviewSnapshot,
} from './api';
import { BuildMismatchRecovery } from './components/BuildMismatchRecovery';
import { ConnectionRecovery } from './components/ConnectionRecovery';
import { useOverviewPolling } from './hooks/useOverviewPolling';
import { CollectionPage } from './pages/CollectionPage';
import { LibraryPage } from './pages/LibraryPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { PublishingPage } from './pages/PublishingPage';
import { SettingsPage } from './pages/SettingsPage';

type TabId =
  | 'collection'
  | 'library'
  | 'publishing'
  | 'projects'
  | 'settings';

const tabs = [
  { id: 'collection', label: '采集', mark: '01' },
  { id: 'library', label: '外链库', mark: '02' },
  { id: 'publishing', label: '发布', mark: '03' },
  { id: 'projects', label: '项目', mark: '04' },
  { id: 'settings', label: '设置', mark: '05' },
] satisfies Array<{ id: TabId; label: string; mark: string }>;

const runtimeUiApi = createRuntimeUiApi();

function normalizeOverview(
  snapshot: UiOverviewSnapshot,
): UiOverviewSnapshot {
  const storageModeSupported = snapshot.storageModeSupported
    ?? snapshot.settings.storageMode !== undefined;
  const storageMode = storageModeSupported
    ? (snapshot.settings.storageMode ?? 'local')
    : 'google';
  return {
    ...snapshot,
    buildId: snapshot.buildId ?? '',
    storageModeSupported,
    localData: snapshot.localData ?? {
      queue: 0,
      published: 0,
      domains: 0,
      collectionTasks: 0,
      library: 0,
    },
    collection: snapshot.collection ?? {
      running: false,
      tasks: [],
      selectedTab: null,
      locatorHealth: null,
    },
    publishing: snapshot.publishing
      ? {
          ...snapshot.publishing,
          auditCount: snapshot.publishing.auditCount ?? 0,
        }
      : {
          running: false,
          currentTask: null,
          metrics: {
            pending: 0,
            skipped: 0,
            published: 0,
            pendingModeration: 0,
            unknown: 0,
            linkRemoved: 0,
            failed: 0,
          },
          auditCount: 0,
        },
    projects: snapshot.projects,
    settings: {
      ...snapshot.settings,
      storageMode,
    },
  };
}

export function App({ api = runtimeUiApi }: { api?: UiApi }) {
  const [active, setActive] = useState<TabId>('collection');
  const [publishingEntryRequest, setPublishingEntryRequest] =
    useState<Promise<PublishingWorkbenchSnapshot> | null>(null);
  const loadOverview = useCallback(async () => {
    return normalizeOverview(await api.getOverview());
  }, [api]);
  const {
    snapshot,
    error,
    refresh: refreshSnapshot,
  } = useOverviewPolling(loadOverview);

  useEffect(() => {
    if (
      snapshot?.buildId === EXTENSION_BUILD_ID
      && snapshot.collection.running
    ) {
      void api.wakeCollection().catch(() => undefined);
    }
  }, [api, snapshot?.buildId, snapshot?.collection.running]);

  if (error) {
    return (
      <ConnectionRecovery
        error={error}
        connectGoogle={() => api.connectGoogle()}
        reload={refreshSnapshot}
      />
    );
  }
  if (!snapshot) {
    return (
      <main className="panel-shell loading-state" aria-label="正在读取扩展状态">
        <div className="loading-line" /><div className="loading-block" />
      </main>
    );
  }
  if (snapshot.buildId !== EXTENSION_BUILD_ID) {
    return (
      <BuildMismatchRecovery
        backgroundBuildId={snapshot.buildId}
        reload={() => api.reloadExtension()}
      />
    );
  }

  const localStorageError = snapshot.settings.storageMode === 'local';
  const googleRateLimited = !localStorageError && (
    snapshot.connectionError?.includes('Google Sheets 请求过于频繁')
    ?? false
  );
  const page = {
    collection: (
      <CollectionPage
        api={api}
        snapshot={snapshot}
        onChanged={async () => { await refreshSnapshot(); }}
      />
    ),
    library: (
      <LibraryPage
        api={api}
        snapshot={snapshot}
        onChanged={async () => { await refreshSnapshot(); }}
      />
    ),
    publishing: (
      <PublishingPage
        api={api}
        snapshot={snapshot}
        entryRequest={publishingEntryRequest}
        onChanged={async () => { await refreshSnapshot(); }}
      />
    ),
    projects: (
      <ProjectsPage
        api={api}
        snapshot={snapshot}
        onChanged={async () => { await refreshSnapshot(); }}
      />
    ),
    settings: (
      <SettingsPage
        api={api}
        snapshot={snapshot}
        onChanged={async () => { await refreshSnapshot(); }}
      />
    ),
  }[active];

  return (
    <main className="panel-shell">
      <div className="panel-content">
        {snapshot.connectionError && (
          <aside className="connection-warning" role="alert">
            <div>
              <strong>
                {localStorageError
                  ? '本地数据存储暂时不可用'
                  : googleRateLimited
                  ? 'Google Sheets 请求暂时受限'
                  : 'Google Sheets 需要重新连接'}
              </strong>
              <p>{snapshot.connectionError}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (googleRateLimited) {
                  void refreshSnapshot();
                } else {
                  setActive('settings');
                }
              }}
            >
              {googleRateLimited ? '重试' : '前往设置'}
            </button>
          </aside>
        )}
        {page}
      </div>
      <nav className="bottom-nav" aria-label="主导航">
        {tabs.map((tab) => {
          const auditCount = tab.id === 'publishing'
            && snapshot.publishing.auditCount > 0
            ? ` ${snapshot.publishing.auditCount}`
            : '';
          return (
            <button
              type="button"
              key={tab.id}
              aria-label={tab.label}
              aria-current={active === tab.id ? 'page' : undefined}
              onClick={() => {
                if (tab.id === 'publishing') {
                  const request = api.extractCurrentPublishingTab();
                  void request.catch(() => undefined);
                  setPublishingEntryRequest(request);
                }
                setActive(tab.id);
              }}
            >
              <span>{tab.mark}</span>{tab.label}
              {auditCount && <span aria-hidden="true">{auditCount}</span>}
            </button>
          );
        })}
      </nav>
    </main>
  );
}

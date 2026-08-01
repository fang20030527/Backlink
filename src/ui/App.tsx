import { useCallback, useEffect, useState } from 'react';
import { EXTENSION_BUILD_ID } from '../core/build';
import { createRuntimeUiApi, type UiApi, type UiSnapshot } from './api';
import { BuildMismatchRecovery } from './components/BuildMismatchRecovery';
import { ConnectionRecovery } from './components/ConnectionRecovery';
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

function normalizeProject(
  project: UiSnapshot['projects'][number],
): UiSnapshot['projects'][number] {
  return {
    ...project,
    collectionMaxRows: project.collectionMaxRows ?? 1_000,
    collectionMaxPages: project.collectionMaxPages ?? 20,
    allowBodyLinkFallback: project.allowBodyLinkFallback ?? true,
    extraSpamDomainTokens: project.extraSpamDomainTokens ?? [],
  };
}

function normalizeSnapshot(snapshot: UiSnapshot): UiSnapshot {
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
    library: snapshot.library ?? {
      records: [],
      defaultState: 'eligible',
    },
    publishing: snapshot.publishing ?? {
      running: snapshot.running ?? false,
      rows: [],
      currentTask: snapshot.currentTask ?? null,
      metrics: {
        pending: snapshot.metrics.pending ?? 0,
        skipped: snapshot.metrics.skipped ?? 0,
        published: snapshot.metrics.published ?? 0,
        pendingModeration: 0,
        unknown: 0,
        linkRemoved: 0,
        failed: 0,
      },
    },
    projects: snapshot.projects.map(normalizeProject),
    settings: {
      ...snapshot.settings,
      storageMode,
    },
  };
}

export function App({ api = createRuntimeUiApi() }: { api?: UiApi }) {
  const [active, setActive] = useState<TabId>('collection');
  const [snapshot, setSnapshot] = useState<UiSnapshot | null>(null);
  const [error, setError] = useState('');

  const refreshSnapshot = useCallback(async () => {
    try {
      const value = await api.getSnapshot();
      const normalized = normalizeSnapshot(value);
      setSnapshot(normalized);
      setError('');
      if (
        normalized.buildId === EXTENSION_BUILD_ID
        && normalized.collection.running
      ) {
        void api.wakeCollection().catch(() => undefined);
      }
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法读取扩展状态');
      return false;
    }
  }, [api]);

  useEffect(() => {
    void refreshSnapshot();
    const refreshInterval = window.setInterval(() => {
      void refreshSnapshot();
    }, 2_000);
    return () => window.clearInterval(refreshInterval);
  }, [refreshSnapshot]);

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
          const auditCount = tab.id === 'publishing' && snapshot.audits.length > 0
            ? ` ${snapshot.audits.length}`
            : '';
          return (
            <button
              type="button"
              key={tab.id}
              aria-label={tab.label}
              aria-current={active === tab.id ? 'page' : undefined}
              onClick={() => setActive(tab.id)}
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

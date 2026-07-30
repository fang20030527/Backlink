import { useCallback, useEffect, useState } from 'react';
import { createRuntimeUiApi, type UiApi, type UiSnapshot } from './api';
import { AuditPage } from './pages/AuditPage';
import { ConnectionRecovery } from './components/ConnectionRecovery';
import { ProjectsPage } from './pages/ProjectsPage';
import { RunPage } from './pages/RunPage';
import { SettingsPage } from './pages/SettingsPage';

type TabId = 'run' | 'audit' | 'projects' | 'settings';

const tabs: Array<{ id: TabId; label: string; mark: string }> = [
  { id: 'run', label: '运行', mark: '01' },
  { id: 'audit', label: '审核', mark: '02' },
  { id: 'projects', label: '项目', mark: '03' },
  { id: 'settings', label: '设置', mark: '04' },
];

function normalizeSnapshot(snapshot: UiSnapshot): UiSnapshot {
  const storageModeSupported = snapshot.storageModeSupported
    ?? snapshot.settings.storageMode !== undefined;
  const storageMode = storageModeSupported
    ? (snapshot.settings.storageMode ?? 'local')
    : 'google';
  return {
    ...snapshot,
    storageModeSupported,
    localData: snapshot.localData ?? {
      queue: 0,
      published: 0,
      domains: 0,
      collectionTasks: 0,
      library: 0,
    },
    settings: {
      ...snapshot.settings,
      storageMode,
    },
  };
}

export function App({ api = createRuntimeUiApi() }: { api?: UiApi }) {
  const [active, setActive] = useState<TabId>('run');
  const [snapshot, setSnapshot] = useState<UiSnapshot | null>(null);
  const [error, setError] = useState('');

  const refreshSnapshot = useCallback(async () => {
    try {
      const value = await api.getSnapshot();
      setSnapshot(normalizeSnapshot(value));
      setError('');
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法读取扩展状态');
      return false;
    }
  }, [api]);

  useEffect(() => {
    void refreshSnapshot();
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

  const localStorageError = snapshot.settings.storageMode === 'local';
  const googleRateLimited = !localStorageError && (
    snapshot.connectionError?.includes('Google Sheets 请求过于频繁')
    ?? false
  );
  const page = {
    run: (
      <RunPage
        api={api}
        snapshot={snapshot}
        onRunningChange={(running) => setSnapshot({ ...snapshot, running })}
      />
    ),
    audit: <AuditPage api={api} snapshot={snapshot} />,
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
          const auditCount = tab.id === 'audit' && snapshot.audits.length > 0
            ? ` ${snapshot.audits.length}`
            : '';
          return (
            <button
              type="button"
              key={tab.id}
              aria-label={`${tab.label}${auditCount}`}
              aria-current={active === tab.id ? 'page' : undefined}
              onClick={() => setActive(tab.id)}
            >
              <span>{tab.mark}</span>{tab.label}{auditCount}
            </button>
          );
        })}
      </nav>
    </main>
  );
}

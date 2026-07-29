import { useEffect, useState } from 'react';
import { createRuntimeUiApi, type UiApi, type UiSnapshot } from './api';
import { AuditPage } from './pages/AuditPage';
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

export function App({ api = createRuntimeUiApi() }: { api?: UiApi }) {
  const [active, setActive] = useState<TabId>('run');
  const [snapshot, setSnapshot] = useState<UiSnapshot | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let activeRequest = true;
    void api.getSnapshot()
      .then((value) => activeRequest && setSnapshot(value))
      .catch((reason: unknown) => {
        if (activeRequest) {
          setError(reason instanceof Error ? reason.message : '无法读取扩展状态');
        }
      });
    return () => { activeRequest = false; };
  }, [api]);

  if (error) {
    return (
      <main className="panel-shell error-state">
        <span className="empty-mark">!</span>
        <h1>连接尚未就绪</h1>
        <p>{error}</p>
      </main>
    );
  }
  if (!snapshot) {
    return (
      <main className="panel-shell loading-state" aria-label="正在读取扩展状态">
        <div className="loading-line" /><div className="loading-block" />
      </main>
    );
  }

  const page = {
    run: (
      <RunPage
        api={api}
        snapshot={snapshot}
        onRunningChange={(running) => setSnapshot({ ...snapshot, running })}
      />
    ),
    audit: <AuditPage api={api} snapshot={snapshot} />,
    projects: <ProjectsPage api={api} snapshot={snapshot} />,
    settings: <SettingsPage api={api} snapshot={snapshot} />,
  }[active];

  return (
    <main className="panel-shell">
      <div className="panel-content">{page}</div>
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

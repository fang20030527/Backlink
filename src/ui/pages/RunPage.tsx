import type { UiApi, UiSnapshot } from '../api';
import { StatusCard } from '../components/StatusCard';

interface RunPageProps {
  api: UiApi;
  snapshot: UiSnapshot;
  onRunningChange(running: boolean): void;
}

export function RunPage({ api, snapshot, onRunningChange }: RunPageProps) {
  async function toggleRunning() {
    if (snapshot.running) {
      await api.pause();
      onRunningChange(false);
    } else {
      await api.resume();
      onRunningChange(true);
    }
  }

  return (
    <section className="page page--run" aria-labelledby="run-title">
      <header className="masthead">
        <div>
          <span className="eyebrow">Backlink operations</span>
          <h1 id="run-title">外链流水线</h1>
        </div>
        <span className={`run-state ${snapshot.running ? 'is-live' : ''}`}>
          <i />{snapshot.running ? '运行中' : '已暂停'}
        </span>
      </header>

      <div className="project-strip">
        <span>当前项目</span>
        <strong>
          {snapshot.projects.find(({ id }) => id === snapshot.activeProjectId)?.name
            ?? '未选择'}
        </strong>
      </div>

      <div className="metric-grid">
        <StatusCard value={snapshot.metrics.pending} label="待处理" tone="ink" />
        <StatusCard value={snapshot.metrics.skipped} label="已跳过" tone="warning" />
        <StatusCard value={snapshot.metrics.published} label="已发布" tone="success" />
      </div>

      <article className="current-task">
        <span className="eyebrow">Current operation</span>
        {snapshot.currentTask ? (
          <>
            <h2>{snapshot.currentTask.phase}</h2>
            <p>{snapshot.currentTask.url}</p>
          </>
        ) : (
          <p className="empty-copy">队列空闲，等待新的采集批次。</p>
        )}
      </article>

      <div className="action-row">
        <button className="button button--ghost" onClick={() => void toggleRunning()}>
          {snapshot.running ? '暂停' : '继续'}
        </button>
        <button
          className="button button--primary"
          disabled={!snapshot.currentTask}
          onClick={() => snapshot.currentTask
            && void api.openTask(snapshot.currentTask.id)}
        >
          打开当前页 ↗
        </button>
      </div>
    </section>
  );
}

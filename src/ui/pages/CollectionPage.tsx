import { useMemo, useRef, useState } from 'react';
import type { CollectionTask } from '../../collection/models';
import type { MirrorTabSummary } from '../../platform/collection-controller';
import type { UiApi, UiOverviewSnapshot } from '../api';
import {
  collectionStatusLabel,
  collectionTaskProgressLabel,
} from '../collection-task-label';

const PAUSE_REASON_LABELS: Record<string, string> = {
  mirror_tab_closed: '工作标签页已关闭',
  mirror_session_missing: '采集会话已失效，请重新选择标签页',
  user_paused: '用户已暂停',
  schema_changed: 'Semrush 返回结构已变化',
  candidate_permission_missing: '缺少候选站点访问权限，请授权后恢复',
};

export function CollectionPage({
  api,
  snapshot,
  onChanged,
}: {
  api: UiApi;
  snapshot: UiOverviewSnapshot;
  onChanged(): Promise<void>;
}) {
  const project = snapshot.projects.find(
    ({ id }) => id === snapshot.activeProjectId,
  ) ?? snapshot.projects[0];
  const [targets, setTargets] = useState('');
  const [maxRows, setMaxRows] = useState(
    project?.legacyCollectionMaxRows ?? snapshot.settings.maxRows,
  );
  const [maxPages, setMaxPages] = useState(
    project?.legacyCollectionMaxPages ?? snapshot.settings.maxPages,
  );
  const [selectedTab, setSelectedTab] = useState<MirrorTabSummary | null>(
    snapshot.collection.selectedTab,
  );
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState('');
  const activeTask = useMemo(() => snapshot.collection.tasks.find((task) => (
    task.status === 'collecting'
    || task.status === 'probing'
    || task.status === 'needs_attention'
  )), [snapshot.collection.tasks]);

  async function run(action: () => Promise<void>): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage('');
    try {
      await action();
      await onChanged();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : '操作失败');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function chooseCurrentTab(): Promise<void> {
    await run(async () => {
      const selected = await api.selectCurrentMirrorTab();
      setSelectedTab(selected);
    });
  }

  async function createAndStart(): Promise<void> {
    await run(async () => {
      if (!project) throw new Error('请先创建并选择项目');
      if (!selectedTab) throw new Error('请先选择当前 Semrush 镜像标签页');
      const taskId = await api.createCollection({
        projectId: project.id,
        targetDomainsText: targets,
        maxRows,
        maxPages,
      });
      await api.startCollection(taskId, selectedTab.tabId);
    });
  }

  function deleteTask(task: CollectionTask): void {
    const target = task.targetDomains[0] ?? '未命名目标';
    const shortId = task.id.slice(-6);
    const confirmed = window.confirm(
      `删除采集任务？\n\n目标：${target}\n任务：${shortId}`
      + '\n\n只删除任务记录，外链库数据会保留。',
    );
    if (!confirmed) return;
    void run(() => api.deleteCollection(task.id));
  }

  return (
    <section className="page page--collection" aria-labelledby="collection-title">
      <header className="masthead">
        <div>
          <span className="eyebrow">Semrush capture</span>
          <h1 id="collection-title">外链采集</h1>
        </div>
        <span className={`run-state ${snapshot.collection.running ? 'is-live' : ''}`}>
          <i />{snapshot.collection.running ? '采集中' : '已暂停'}
        </span>
      </header>

      <div className="project-strip">
        <span>当前项目</span>
        <strong>{project?.title ?? '未选择'}</strong>
      </div>
      <p className="section-note">
        手动登录 Semrush 官方站或镜像站。插件只控制你明确选择的标签页。
        发布不会在采集完成后自动启动。
      </p>

      <div className="mirror-card">
        <div>
          <span className="eyebrow">工作标签页</span>
          <strong>{selectedTab?.title ?? '尚未选择'}</strong>
          <small>{selectedTab?.origin ?? '支持 HTTP / HTTPS 镜像站'}</small>
        </div>
        <button
          className="button button--ghost"
          type="button"
          disabled={busy}
          onClick={() => void chooseCurrentTab()}
        >
          选择当前标签页
        </button>
      </div>

      <form className="stack-form collection-form" onSubmit={(event) => {
        event.preventDefault();
        void createAndStart();
      }}>
        <label>目标域名
          <textarea
            value={targets}
            onChange={(event) => setTargets(event.target.value)}
            placeholder={'每行一个域名\nexample.com\ncompetitor.example'}
          />
        </label>
        <div className="field-pair">
          <label>最多行数
            <input
              type="number"
              min="1"
              value={maxRows}
              onChange={(event) => setMaxRows(Number(event.target.value))}
            />
          </label>
          <label>最多页数
            <input
              type="number"
              min="1"
              value={maxPages}
              onChange={(event) => setMaxPages(Number(event.target.value))}
            />
          </label>
        </div>
        <button
          className="button button--primary"
          type="submit"
          disabled={busy || !project}
        >
          {busy ? '处理中…' : '开始采集'}
        </button>
        {message && <p className="action-feedback action-feedback--error" role="alert">{message}</p>}
      </form>

      {selectedTab && (
        <div className="locator-strip" aria-label="镜像元素定位">
          <span>自动定位失败时：</span>
          {(['search', 'submit', 'next'] as const).map((kind) => (
            <button
              type="button"
              key={kind}
              onClick={() => void run(
                () => api.pickMirrorLocator(selectedTab.tabId, kind),
              )}
            >
              {kind === 'search' ? '选搜索框' : kind === 'submit' ? '选查询按钮' : '选下一页'}
            </button>
          ))}
        </div>
      )}

      <div className="section-heading">
        <h2>采集任务</h2>
        <span>{snapshot.collection.tasks.length}</span>
      </div>
      <div className="task-list">
        {snapshot.collection.tasks.length === 0 && (
          <p className="empty-copy">尚无采集任务。</p>
        )}
        {snapshot.collection.tasks.map((task) => {
          const currentTarget = task.targetDomains[task.currentTargetIndex] ?? '—';
          const deleteTarget = task.targetDomains[0] ?? '未命名目标';
          const isRunning = task.status === 'collecting'
            || task.status === 'probing';
          const storedCount = task.storedCount ?? null;
          return (
            <article className="task-row" key={task.id}>
              <div className="task-row__head">
                <strong>{currentTarget}</strong>
                <div className="task-row__controls">
                  <span data-status={task.status}>
                    {collectionStatusLabel(task.status)}
                  </span>
                  <button
                    className="task-delete-button"
                    type="button"
                    aria-label={`删除 ${deleteTarget} 任务 ${task.id.slice(-6)}`}
                    title={isRunning ? '请先停止任务再删除' : '删除任务'}
                    disabled={busy || isRunning}
                    onClick={() => deleteTask(task)}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24">
                      <path d="M9 3h6l1 2h4v2H4V5h4l1-2Zm-2 6h10l-1 11H8L7 9Zm3 2v7h2v-7h-2Zm4 0v7h2v-7h-2Z" />
                    </svg>
                  </button>
                </div>
              </div>
              <p>{collectionTaskProgressLabel(task, storedCount)}</p>
              {task.pauseReason && (
                <small>
                  {PAUSE_REASON_LABELS[task.pauseReason] ?? task.pauseReason}
                </small>
              )}
              <div className="inline-actions">
                {task.status === 'draft' && selectedTab && (
                  <button type="button" onClick={() => void run(
                    () => api.startCollection(task.id, selectedTab.tabId),
                  )}>开始</button>
                )}
                {(task.status === 'collecting' || task.status === 'probing') && (
                  <button type="button" onClick={() => void run(
                    () => api.pauseCollection(task.id),
                  )}>暂停</button>
                )}
                {(task.status === 'paused' || task.status === 'needs_attention') && (
                  <button type="button" onClick={() => void run(
                    () => api.resumeCollection(
                      task.id,
                      selectedTab?.tabId,
                      task.pauseReason === 'candidate_permission_missing',
                    ),
                  )}>
                    {task.pauseReason === 'candidate_permission_missing'
                      ? '授权候选网站并恢复'
                      : task.status === 'needs_attention'
                        ? '重新选择并恢复'
                        : '继续'}
                  </button>
                )}
                {!['completed', 'stopped', 'failed'].includes(task.status) && (
                  <button type="button" onClick={() => void run(
                    () => api.stopCollection(task.id),
                  )}>停止</button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {activeTask?.status === 'needs_attention' && (
        <aside className="attention-note">
          “需要处理”表示镜像标签页、登录状态或页面元素定位需要人工恢复。
        </aside>
      )}
      <p className="quiet-metric">
        发布待处理 <span>{snapshot.publishing.metrics.pending.toLocaleString()}</span>
      </p>
    </section>
  );
}

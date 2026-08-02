import { useEffect, useRef, useState } from 'react';
import type { PublishingPageResult } from '../../platform/publishing-controller';
import type { UiApi, UiOverviewSnapshot } from '../api';
import { StatusCard } from '../components/StatusCard';
import { AuditPage } from './AuditPage';

export function PublishingPage({
  api,
  snapshot,
  onChanged,
}: {
  api: UiApi;
  snapshot: UiOverviewSnapshot;
  onChanged(): Promise<void>;
}) {
  const [tab, setTab] = useState<'queue' | 'audit'>('queue');
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [queue, setQueue] = useState<PublishingPageResult | null>(null);
  const [queueError, setQueueError] = useState('');
  const [queueLoading, setQueueLoading] = useState(true);
  const [retryVersion, setRetryVersion] = useState(0);
  const requestGeneration = useRef(0);
  const pageCount = Math.max(1, Math.ceil((queue?.total ?? 0) / 100));

  useEffect(() => {
    if (tab !== 'queue') return;
    const generation = requestGeneration.current + 1;
    requestGeneration.current = generation;
    setQueueLoading(true);
    setQueueError('');
    void api.getPublishingPage({ page, pageSize: 100 }).then((value) => {
      if (requestGeneration.current === generation) setQueue(value);
    }).catch((reason: unknown) => {
      if (requestGeneration.current !== generation) return;
      setQueueError(
        reason instanceof Error ? reason.message : '无法读取发布队列',
      );
    }).finally(() => {
      if (requestGeneration.current === generation) setQueueLoading(false);
    });
    return () => {
      if (requestGeneration.current === generation) {
        requestGeneration.current += 1;
      }
    };
  }, [api, page, retryVersion, tab]);

  async function toggle(): Promise<void> {
    try {
      setError('');
      if (snapshot.publishing.running) {
        await api.pausePublishing();
      } else {
        await api.startPublishing();
      }
      await onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败');
    }
  }

  return (
    <section className="page page--publishing" aria-labelledby="publishing-title">
      <header className="masthead">
        <div>
          <span className="eyebrow">Comment publishing</span>
          <h1 id="publishing-title">发布</h1>
        </div>
        <span className={`run-state ${snapshot.publishing.running ? 'is-live' : ''}`}>
          <i />{snapshot.publishing.running ? '运行中' : '已暂停'}
        </span>
      </header>
      <div className="subnav" role="tablist" aria-label="发布视图">
        <button
          role="tab"
          aria-selected={tab === 'queue'}
          onClick={() => setTab('queue')}
        >队列</button>
        <button
          role="tab"
          aria-selected={tab === 'audit'}
          onClick={() => setTab('audit')}
        >待审核 {snapshot.publishing.auditCount}</button>
      </div>

      {tab === 'audit' ? (
        <AuditPage api={api} onChanged={onChanged} />
      ) : (
        <>
          <div className="metric-grid metric-grid--four">
            <StatusCard value={snapshot.publishing.metrics.pending} label="待处理" tone="ink" />
            <StatusCard value={snapshot.publishing.metrics.published} label="外链成功" tone="success" />
            <StatusCard value={snapshot.publishing.metrics.pendingModeration} label="待审核" tone="warning" />
            <StatusCard value={snapshot.publishing.metrics.unknown} label="结果未知" tone="warning" />
            <StatusCard value={snapshot.publishing.metrics.linkRemoved} label="链接被移除" tone="warning" />
            <StatusCard value={snapshot.publishing.metrics.failed} label="明确失败" tone="warning" />
          </div>
          <article className="current-task">
            <span className="eyebrow">Current publishing task</span>
            {snapshot.publishing.currentTask ? (
              <>
                <h2>{snapshot.publishing.currentTask.phase}</h2>
                <p>{snapshot.publishing.currentTask.url}</p>
              </>
            ) : (
              <p className="empty-copy">发布队列当前空闲。</p>
            )}
          </article>
          <div className="action-row">
            <button
              className="button button--ghost"
              type="button"
              onClick={() => void toggle()}
            >
              {snapshot.publishing.running ? '暂停发布' : '开始发布'}
            </button>
            <button
              className="button button--primary"
              type="button"
              disabled={!snapshot.publishing.currentTask}
              onClick={() => snapshot.publishing.currentTask
                && void api.openTask(snapshot.publishing.currentTask.id)}
            >
              打开当前页 ↗
            </button>
          </div>
          {error && <p className="action-feedback action-feedback--error" role="alert">{error}</p>}
          {queueError && (
            <div className="page-local-error" role="alert">
              <span>{queueError}</span>
              <button
                type="button"
                onClick={() => setRetryVersion((value) => value + 1)}
              >
                重试
              </button>
            </div>
          )}
          {queueLoading && !queue && (
            <p className="empty-copy">正在读取发布队列…</p>
          )}
          <div className="queue-list">
            {(queue?.rows ?? []).map((row) => (
              <article key={row.id}>
                <strong>{row.sourceDomain}</strong>
                <span>{row.status}</span>
                <small>{row.url}</small>
              </article>
            ))}
          </div>
          <nav className="pager" aria-label="发布队列分页">
            <button
              type="button"
              disabled={queueLoading || page === 0}
              onClick={() => setPage((value) => Math.max(0, value - 1))}
            >
              上一页
            </button>
            <span>第 {page + 1} / {pageCount} 页</span>
            <button
              type="button"
              disabled={queueLoading || page + 1 >= pageCount}
              onClick={() => setPage((value) => value + 1)}
            >
              下一页
            </button>
          </nav>
        </>
      )}
    </section>
  );
}

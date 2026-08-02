import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  UiApi,
  UiOverviewSnapshot,
} from '../api';
import type { LibraryPageResult } from '../../platform/collection-controller';
import { collectionTaskOptionLabel } from '../collection-task-label';

export function LibraryPage({
  api,
  snapshot,
  onChanged,
}: {
  api: UiApi;
  snapshot: UiOverviewSnapshot;
  onChanged(): Promise<void>;
}) {
  const taskOptions = useMemo(() => (
    [...snapshot.collection.tasks].sort(
      (left, right) => (
        right.updatedAt.localeCompare(left.updatedAt)
        || right.createdAt.localeCompare(left.createdAt)
        || right.id.localeCompare(left.id)
      ),
    )
  ), [snapshot.collection.tasks]);
  const [state, setState] = useState('eligible');
  const [taskId, setTaskId] = useState<string | null>(
    () => taskOptions[0]?.id ?? null,
  );
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<LibraryPageResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailError, setDetailError] = useState('');
  const [retryVersion, setRetryVersion] = useState(0);
  const requestGeneration = useRef(0);
  const rows = result?.rows ?? [];
  const targets = result?.targetDomains ?? [];
  const reasons = result?.filterReasons ?? [];
  const selectedTask = taskOptions.find(({ id }) => id === taskId);
  const pageCount = Math.max(1, Math.ceil((result?.total ?? 0) / 100));

  const retry = useCallback(() => {
    setRetryVersion((value) => value + 1);
  }, []);

  useEffect(() => {
    const generation = requestGeneration.current + 1;
    requestGeneration.current = generation;
    setLoading(true);
    setDetailError('');
    void api.getLibraryPage({
      page,
      pageSize: 100,
      taskId: taskId ?? '',
      state,
      targetDomain: target,
      filterReason: reason,
    }).then((value) => {
      if (requestGeneration.current !== generation) return;
      setResult(value);
    }).catch((error: unknown) => {
      if (requestGeneration.current !== generation) return;
      setDetailError(
        error instanceof Error ? error.message : '无法读取外链库',
      );
    }).finally(() => {
      if (requestGeneration.current === generation) setLoading(false);
    });
    return () => {
      if (requestGeneration.current === generation) {
        requestGeneration.current += 1;
      }
    };
  }, [api, page, reason, retryVersion, state, target, taskId]);

  useEffect(() => {
    setTaskId((current) => {
      if (current === '') return current;
      if (current && taskOptions.some(({ id }) => id === current)) {
        return current;
      }
      return taskOptions[0]?.id ?? null;
    });
  }, [taskOptions]);

  useEffect(() => {
    if (target && !targets.includes(target)) setTarget('');
  }, [target, targets]);

  useEffect(() => {
    if (reason && !reasons.includes(reason)) setReason('');
  }, [reason, reasons]);

  useEffect(() => {
    const visibleIds = new Set(rows
      .filter(({ state: rowState }) => rowState === 'eligible')
      .map(({ id }) => id));
    setSelected((current) => {
      const visible = current.filter((id) => visibleIds.has(id));
      return visible.length === current.length ? current : visible;
    });
  }, [rows]);

  async function run(action: () => Promise<number>): Promise<void> {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const count = await action();
      setMessage(`已处理 ${count} 条记录`);
      setSelected([]);
      await onChanged();
      retry();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page page--library" aria-labelledby="library-title">
      <header className="page-heading">
        <div>
          <span className="eyebrow">Qualified sources</span>
          <h1 id="library-title">外链库</h1>
        </div>
        <span className="counter">{result?.total ?? 0}</span>
      </header>

      <div className="library-filters">
        <label>状态
          <select value={state} onChange={(event) => {
            setState(event.target.value);
            setPage(0);
            setSelected([]);
          }}>
            <option value="eligible">符合条件</option>
            <option value="">全部状态</option>
            <option value="awaiting_probe">等待检测</option>
            <option value="ineligible">不符合</option>
            <option value="filtered_out">已过滤</option>
          </select>
        </label>
        <label>采集任务
          <select aria-label="采集任务" value={taskId ?? ''} onChange={(event) => {
            setTaskId(event.target.value);
            setPage(0);
            setTarget('');
            setReason('');
            setSelected([]);
          }}>
            <option value="">全部</option>
            {taskOptions.map((task) => (
              <option value={task.id} key={task.id}>
                {collectionTaskOptionLabel(task)}
              </option>
            ))}
          </select>
          {selectedTask && (
            <small aria-hidden="true">
              任务短码 {selectedTask.id.slice(-6)} · 最近更新{' '}
              {selectedTask.updatedAt.slice(0, 16).replace('T', ' ')}
            </small>
          )}
        </label>
        <label>目标域名
          <select value={target} onChange={(event) => {
            setTarget(event.target.value);
            setPage(0);
            setReason('');
            setSelected([]);
          }}>
            <option value="">全部</option>
            {targets.map((value) => <option value={value} key={value}>{value}</option>)}
          </select>
        </label>
        <label>原因
          <select value={reason} onChange={(event) => {
            setReason(event.target.value);
            setPage(0);
            setSelected([]);
          }}>
            <option value="">全部</option>
            {reasons.map((value) => <option value={value} key={value}>{value}</option>)}
          </select>
        </label>
      </div>

      <div className="library-actions">
        <span>已选择 {selected.length}</span>
        <button
          className="button button--ghost"
          type="button"
          disabled={busy || selected.length === 0}
          onClick={() => void run(() => api.reprobeLibraryRecords(selected))}
        >
          重新检测
        </button>
        <button
          className="button button--primary"
          type="button"
          disabled={busy || selected.length === 0}
          onClick={() => void run(() => api.queueLibraryRecords(selected))}
        >
          加入发布队列
        </button>
      </div>
      {message && <p className="action-feedback" role="status">{message}</p>}
      {detailError && (
        <div className="page-local-error" role="alert">
          <span>{detailError}</span>
          <button type="button" onClick={retry}>重试</button>
        </div>
      )}
      {loading && !result && <p className="empty-copy">正在读取外链库…</p>}

      <div className="library-list">
        {rows.length === 0 && <p className="empty-copy">当前筛选条件下没有记录。</p>}
        {rows.map((row) => {
          const selectable = row.state === 'eligible';
          const checked = selected.includes(row.id);
          return (
            <article className="library-row" key={row.id}>
              <label className="library-check">
                <input
                  type="checkbox"
                  aria-label={`${row.sourceDomain} ${row.sourceUrl}`}
                  checked={checked}
                  disabled={!selectable}
                  onChange={(event) => setSelected((current) => (
                    event.target.checked
                      ? [...current, row.id]
                      : current.filter((id) => id !== row.id)
                  ))}
                />
                <span>{row.sourceDomain}</span>
              </label>
              <a href={row.sourceUrl} target="_blank" rel="noreferrer">
                {row.sourceUrl}
              </a>
              <div className="library-metrics">
                <span>AS {row.authorityScore ?? '—'}</span>
                <span>{row.followType || '—'}</span>
                <span>{row.linkType || '—'}</span>
                <span>评分 {row.urlScore}</span>
                <span>{row.linkPlacement || row.state}</span>
              </div>
              <small>
                最新评论 {row.latestCommentAt || '未知'}
                {row.filterReason ? ` · ${row.filterReason}` : ''}
              </small>
              <details>
                <summary>查看追踪信息</summary>
                <pre>{JSON.stringify({
                  collectionTaskId: row.collectionTaskId,
                  targetDomain: row.targetDomain,
                  dedupeWinnerId: row.dedupeWinnerId,
                  rawMetrics: row.rawMetrics,
                }, null, 2)}</pre>
              </details>
            </article>
          );
        })}
      </div>
      <nav className="pager" aria-label="外链库分页">
        <button
          type="button"
          disabled={loading || page === 0}
          onClick={() => {
            setSelected([]);
            setPage((value) => Math.max(0, value - 1));
          }}
        >
          上一页
        </button>
        <span>第 {page + 1} / {pageCount} 页</span>
        <button
          type="button"
          disabled={loading || page + 1 >= pageCount}
          onClick={() => {
            setSelected([]);
            setPage((value) => value + 1);
          }}
        >
          下一页
        </button>
      </nav>
    </section>
  );
}

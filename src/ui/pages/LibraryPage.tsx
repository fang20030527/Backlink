import { useMemo, useState } from 'react';
import type { UiApi, UiSnapshot } from '../api';

export function LibraryPage({
  api,
  snapshot,
  onChanged,
}: {
  api: UiApi;
  snapshot: UiSnapshot;
  onChanged(): Promise<void>;
}) {
  const [state, setState] = useState('eligible');
  const [taskId, setTaskId] = useState('');
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const rows = useMemo(() => snapshot.library.records.filter((row) => (
    (!state || row.state === state)
    && (!taskId || row.collectionTaskId === taskId)
    && (!target || row.targetDomain === target)
    && (!reason || row.filterReason === reason)
  )), [snapshot.library.records, state, taskId, target, reason]);
  const targets = [...new Set(snapshot.library.records.map(
    ({ targetDomain }) => targetDomain,
  ))];
  const reasons = [...new Set(snapshot.library.records.map(
    ({ filterReason }) => filterReason,
  ).filter(Boolean))];

  async function run(action: () => Promise<number>): Promise<void> {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const count = await action();
      setMessage(`已处理 ${count} 条记录`);
      setSelected([]);
      await onChanged();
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
        <span className="counter">{snapshot.library.records.length}</span>
      </header>

      <div className="library-filters">
        <label>状态
          <select value={state} onChange={(event) => setState(event.target.value)}>
            <option value="eligible">符合条件</option>
            <option value="">全部状态</option>
            <option value="awaiting_probe">等待检测</option>
            <option value="ineligible">不符合</option>
            <option value="filtered_out">已过滤</option>
          </select>
        </label>
        <label>采集任务
          <select value={taskId} onChange={(event) => setTaskId(event.target.value)}>
            <option value="">全部</option>
            {snapshot.collection.tasks.map((task) => (
              <option value={task.id} key={task.id}>
                {task.targetDomains.join(', ')}
              </option>
            ))}
          </select>
        </label>
        <label>目标域名
          <select value={target} onChange={(event) => setTarget(event.target.value)}>
            <option value="">全部</option>
            {targets.map((value) => <option value={value} key={value}>{value}</option>)}
          </select>
        </label>
        <label>原因
          <select value={reason} onChange={(event) => setReason(event.target.value)}>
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
    </section>
  );
}

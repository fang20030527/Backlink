import { useEffect, useRef, useState } from 'react';
import type { AuditItem, UiApi } from '../api';

export function AuditPage({
  api,
  onChanged,
}: {
  api: UiApi;
  onChanged(): Promise<void>;
}) {
  const [page, setPage] = useState(0);
  const [item, setItem] = useState<AuditItem | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detailError, setDetailError] = useState('');
  const [retryVersion, setRetryVersion] = useState(0);
  const requestGeneration = useRef(0);
  const [comment, setComment] = useState(item?.comment ?? '');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    const generation = requestGeneration.current + 1;
    requestGeneration.current = generation;
    setLoading(true);
    setDetailError('');
    void api.getAuditPage({ page, pageSize: 1 }).then((result) => {
      if (requestGeneration.current !== generation) return;
      setItem(result.rows[0] ?? null);
      setTotal(result.total);
    }).catch((reason: unknown) => {
      if (requestGeneration.current !== generation) return;
      setDetailError(
        reason instanceof Error ? reason.message : '无法读取审核队列',
      );
    }).finally(() => {
      if (requestGeneration.current === generation) setLoading(false);
    });
    return () => {
      if (requestGeneration.current === generation) {
        requestGeneration.current += 1;
      }
    };
  }, [api, page, retryVersion]);

  useEffect(() => {
    setComment(item?.comment ?? '');
    setFeedback('');
  }, [item?.id, item?.comment]);

  async function run(action: () => Promise<void>, success: string): Promise<void> {
    try {
      setFeedback('');
      await action();
      setFeedback(success);
      await onChanged();
      setRetryVersion((value) => value + 1);
    } catch (reason) {
      setFeedback(reason instanceof Error ? reason.message : '操作失败');
    }
  }

  if (loading && !item) {
    return <p className="empty-copy">正在读取审核队列…</p>;
  }

  if (!item && !detailError) {
    return (
      <section className="page empty-state">
        <span className="empty-mark">✓</span>
        <h1>审核队列已清空</h1>
        <p>半自动生成的评论会在这里等待你确认。</p>
      </section>
    );
  }
  if (!item) {
    return (
      <div className="page-local-error" role="alert">
        <span>{detailError}</span>
        <button
          type="button"
          onClick={() => setRetryVersion((value) => value + 1)}
        >
          重试
        </button>
      </div>
    );
  }

  return (
    <section className="page page--audit" aria-labelledby="audit-title">
      <header className="page-heading">
        <div>
          <span className="eyebrow">Human review</span>
          <h1 id="audit-title">待审核评论</h1>
        </div>
        <span className="counter">{page + 1} / {total}</span>
      </header>

      <article className="audit-card">
        <div className="audit-meta">
          <span>{item.domain}</span><span>{item.language}</span><span>{item.adapter}</span>
        </div>
        <h2>{item.title}</h2>
        <label htmlFor="audit-comment">评论内容</label>
        <textarea
          id="audit-comment"
          value={comment}
          onChange={(event) => setComment(event.target.value)}
        />
        <div className="quality-row">
          {item.checks.map((check) => <span key={check}>✓ {check}</span>)}
        </div>
        {item.filledAt && (
          <p className="action-feedback" role="status">
            表单已填入。请在目标页面人工检查并明确提交，然后点击“验证提交结果”。
          </p>
        )}
      </article>

      <div className="review-actions">
        <button className="button button--ghost" onClick={() => void run(
          () => api.skipAudit(item.id),
          '已跳过',
        )}>
          跳过
        </button>
        <button className="button button--ghost" onClick={() => void run(
          () => api.regenerateAudit(item.id),
          '已重新生成',
        )}>
          重新生成
        </button>
        <button className="button button--ghost" onClick={() => void api.openTask(item.id)}>
          打开页面
        </button>
        <button className="button button--primary" onClick={() => void run(
          () => api.fillAudit(item.id, comment),
          '',
        )}>
          填入页面
        </button>
        <button
          className="button button--primary"
          disabled={!item.filledAt}
          onClick={() => void run(
            () => api.verifyAudit(item.id),
            '提交结果已记录',
          )}
        >
          验证提交结果
        </button>
      </div>
      {feedback && <p className="action-feedback" role="status">{feedback}</p>}
      {detailError && (
        <div className="page-local-error" role="alert">
          <span>{detailError}</span>
          <button
            type="button"
            onClick={() => setRetryVersion((value) => value + 1)}
          >
            重试
          </button>
        </div>
      )}
      <nav className="pager" aria-label="审核队列分页">
        <button
          type="button"
          disabled={loading || page === 0}
          onClick={() => setPage((value) => Math.max(0, value - 1))}
        >
          上一页
        </button>
        <span>第 {page + 1} / {Math.max(1, total)} 页</span>
        <button
          type="button"
          disabled={loading || page + 1 >= total}
          onClick={() => setPage((value) => value + 1)}
        >
          下一页
        </button>
      </nav>
    </section>
  );
}

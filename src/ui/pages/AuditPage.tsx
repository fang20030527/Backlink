import { useEffect, useState } from 'react';
import type { UiApi, UiSnapshot } from '../api';

export function AuditPage({
  api,
  snapshot,
  onChanged,
}: {
  api: UiApi;
  snapshot: UiSnapshot;
  onChanged(): Promise<void>;
}) {
  const item = snapshot.audits[0] ?? null;
  const [comment, setComment] = useState(item?.comment ?? '');
  const [feedback, setFeedback] = useState('');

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
    } catch (reason) {
      setFeedback(reason instanceof Error ? reason.message : '操作失败');
    }
  }

  if (!item) {
    return (
      <section className="page empty-state">
        <span className="empty-mark">✓</span>
        <h1>审核队列已清空</h1>
        <p>半自动生成的评论会在这里等待你确认。</p>
      </section>
    );
  }

  return (
    <section className="page page--audit" aria-labelledby="audit-title">
      <header className="page-heading">
        <div>
          <span className="eyebrow">Human review</span>
          <h1 id="audit-title">待审核评论</h1>
        </div>
        <span className="counter">1 / {snapshot.audits.length}</span>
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
    </section>
  );
}

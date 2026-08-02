import { useEffect, useRef, useState } from 'react';
import type { AuditItem, UiApi } from '../api';

const RECOVERY_TEXT: Record<string, string> = {
  target_tab_missing: '原标签页已关闭，请重新生成审核记录。',
  target_document_changed: '目标页面已重载或内容已变化，请重新生成审核记录。',
  candidate_permission_missing: '候选站点权限缺失，请再次点击并授予该站点权限。',
  profile_changed: '项目资料已变化，请重新生成审核记录。',
  storage_context_unavailable: '原存储暂时不可用，请恢复原本地或 Google 数据源。',
  fill_failed: '表单填写失败，已回滚全部字段。请检查页面后重试。',
  rollback_failed: '填写失败且回滚未完全成功，页面可能残留部分值，请人工清理。',
  form_changed: '评论表单已变化，未修改任何字段；请重新生成审核记录。',
  target_document_unavailable: '原页面暂时不可用，请恢复该标签页或重新生成。',
  fill_receipt_persistence_failed: '字段已填入，但安全回执保存失败；请在页面人工检查，扩展不会提交。',
  fill_receipt_invalid: '填表回执与审核上下文不一致，请重新生成后再操作。',
  audit_requires_regeneration: '旧审核记录需要重新生成后才能安全填入。',
  project_incomplete: '项目资料不完整，请先补齐标题、URL、描述、锚文本和邮箱。',
  body_link_fallback_unsupported: '当前表单不支持正文锚链接，请重新分析或跳过。',
  queue_record_missing: '原发布队列记录不存在，审核记录已保留，请检查原存储。',
  fill_receipt_missing: '尚未完成安全填入，不能观察提交结果。',
  comment_invalid: '评论未通过最终校验，请按页面语言和内容重新编辑。',
};

function friendlyError(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : String(reason);
  const exact = RECOVERY_TEXT[message];
  if (exact) return exact;
  if (message.startsWith('comment_invalid:')) {
    return `评论未通过最终校验：${message.slice('comment_invalid:'.length)}`;
  }
  if (message.startsWith('candidate_not_publishable:')) {
    return `目标页面当前不再符合条件：${message.slice('candidate_not_publishable:'.length)}`;
  }
  if (message.startsWith('queue_record_state_changed:')) {
    return '原队列状态已变化，审核记录已保留，请刷新并检查原存储。';
  }
  return message || '操作失败';
}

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
  const [commentBody, setCommentBody] = useState('');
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
      setDetailError(friendlyError(reason));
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
    setCommentBody(item?.commentBody ?? '');
    setFeedback('');
  }, [item?.id, item?.commentBody]);

  async function run(
    action: () => Promise<void>,
    success: string,
  ): Promise<void> {
    try {
      setFeedback('');
      await action();
      setFeedback(success);
      await onChanged();
      setRetryVersion((value) => value + 1);
    } catch (reason) {
      setFeedback(friendlyError(reason));
    }
  }

  if (loading && !item) return <p className="empty-copy">正在读取审核队列…</p>;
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
        <button type="button" onClick={() => setRetryVersion((value) => value + 1)}>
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
          <span>{item.domain}</span>
          <span>{item.language}</span>
          <span>{item.adapter}</span>
        </div>
        <h2>{item.articleTitle}</h2>
        <a href={item.finalUrl} target="_blank" rel="noreferrer">
          {item.finalUrl}
        </a>
        {item.excerpt && <p className="audit-excerpt">{item.excerpt}</p>}

        {item.profile && (
          <dl className="audit-profile">
            <div><dt>标题</dt><dd>{item.profile.title}</dd></div>
            <div><dt>URL</dt><dd>{item.profile.url}</dd></div>
            <div><dt>描述</dt><dd>{item.profile.description}</dd></div>
            <div><dt>锚文本</dt><dd>{item.profile.anchorText}</dd></div>
            <div><dt>邮箱</dt><dd>{item.profile.email}</dd></div>
          </dl>
        )}

        <p className="link-placement-preview">
          链接方式：{item.linkPlacement === 'website_field'
            ? '网站字段（评论正文无链接）'
            : item.linkPlacement === 'body_link_fallback'
              ? '正文锚链接（填入时合成）'
              : '需要重新生成'}
        </p>
        <label htmlFor="audit-comment">评论正文（必须保持无链接）</label>
        <textarea
          id="audit-comment"
          value={commentBody}
          onChange={(event) => setCommentBody(event.target.value)}
        />
        <div className="quality-row">
          {item.qualityCodes.map((code) => <span key={code}>✓ {code}</span>)}
        </div>
        {item.requiresRegeneration && (
          <p className="action-feedback action-feedback--error" role="alert">
            {item.recoveryMessage}
          </p>
        )}
        {item.filledAt && (
          <p className="action-feedback" role="status">
            表单已填入。请在目标页面人工检查并由你本人提交；扩展不会点击提交按钮。
          </p>
        )}
      </article>

      <div className="review-actions">
        <button className="button button--ghost" type="button" onClick={() => void run(
          () => api.skipAudit(item.id),
          '已跳过',
        )}>
          跳过
        </button>
        <button className="button button--ghost" type="button" onClick={() => void run(
          () => api.regenerateAudit(item.id),
          '已重新生成',
        )}>
          重新生成
        </button>
        <button className="button button--ghost" type="button" onClick={() => void api.openTask(item.id)}>
          打开页面
        </button>
        <button
          className="button button--primary"
          type="button"
          disabled={item.requiresRegeneration}
          onClick={() => void run(
            () => api.fillAudit(item.id, commentBody),
            '已安全填入，扩展未提交',
          )}
        >
          一键填入
        </button>
        <button
          className="button button--primary"
          type="button"
          disabled={!item.filledAt}
          onClick={() => void run(
            () => api.verifyAudit(item.id),
            '人工提交后的观察结果已记录',
          )}
        >
          验证提交结果
        </button>
      </div>
      {feedback && <p className="action-feedback" role="status">{feedback}</p>}
      {detailError && (
        <div className="page-local-error" role="alert">
          <span>{detailError}</span>
          <button type="button" onClick={() => setRetryVersion((value) => value + 1)}>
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

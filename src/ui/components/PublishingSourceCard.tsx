import type { PublishingSession } from '../../publishing/workbench';

const WARNING_LABELS: Record<string, string> = {
  captcha: 'CAPTCHA / Turnstile',
  no_comments: '当前页面显示 0 条评论',
  comment_activity_unknown: '无法可靠解析评论日期',
  comments_inactive: '现有评论活动较早',
};

export function PublishingSourceCard({
  session,
  articleText,
  onArticleTextChange,
}: {
  session: PublishingSession;
  articleText: string;
  onArticleTextChange(value: string): void;
}) {
  return (
    <article className="publishing-card publishing-source-card">
      <div className="publishing-card__head">
        <div>
          <span className="eyebrow">阶段一 · Page context</span>
          <h2>页面正文</h2>
        </div>
        <div className="publishing-card__status">
          <span className="capability-badge capability-badge--available">
            页面内容已识别
          </span>
          <span className="counter">{articleText.length} / 4000</span>
        </div>
      </div>
      <div className="publishing-page-meta">
        <strong>{session.analysis.title}</strong>
        <span>{session.analysis.language.toUpperCase()}</span>
        <a
          href={session.analysis.pageIdentity.finalUrl}
          target="_blank"
          rel="noreferrer"
        >
          {session.analysis.pageIdentity.finalUrl}
        </a>
      </div>
      {session.analysis.warnings.length > 0 && (
        <aside className="publishing-warning" role="status">
          <strong>可以继续，提交前需人工处理</strong>
          <ul>
            {session.analysis.warnings.map((warning) => (
              <li key={warning}>{WARNING_LABELS[warning] ?? warning}</li>
            ))}
          </ul>
        </aside>
      )}
      <label htmlFor="publishing-article-text">页面正文</label>
      <textarea
        id="publishing-article-text"
        maxLength={4_000}
        value={articleText}
        onChange={(event) => onArticleTextChange(event.target.value)}
      />
      <p className="publishing-note">
        生成只使用这里确认后的正文；修改后需要重新生成评论。
      </p>
    </article>
  );
}

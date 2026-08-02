import type { PublishingSession } from '../../publishing/workbench';
import { validateReviewedComment } from '../../ai/quality';

export function PublishingCommentCard({
  session,
  reviewedComment,
  onReviewedCommentChange,
  embedBodyLink,
  onEmbedBodyLinkChange,
}: {
  session: PublishingSession;
  reviewedComment: string;
  onReviewedCommentChange(value: string): void;
  embedBodyLink: boolean;
  onEmbedBodyLinkChange(value: boolean): void;
}) {
  const translationStale = Boolean(
    session.generated
    && reviewedComment !== session.generated.comment,
  );
  const hasWebsite = Boolean(session.analysis.form?.selectors.website);
  const quality = validateReviewedComment(
    reviewedComment,
    session.analysis,
  );
  return (
    <article className="publishing-card publishing-comment-card">
      <div className="publishing-card__head">
        <div>
          <span className="eyebrow">03 · Human review</span>
          <h2>评论审核</h2>
        </div>
        {session.generated && (
          <span className="counter">{session.generated.language.toUpperCase()}</span>
        )}
      </div>
      <label htmlFor="publishing-original-comment">原语言评论</label>
      <textarea
        id="publishing-original-comment"
        value={reviewedComment}
        onChange={(event) => onReviewedCommentChange(event.target.value)}
        placeholder="生成后可在这里人工修改"
      />
      <div className="quality-row" aria-label="评论质量检查">
        <span>{reviewedComment.length} 字符</span>
        <span>目标语言 {session.analysis.language.toUpperCase()}</span>
        <span>{quality.ok ? '✓ 可填入' : `待修正：${quality.code}`}</span>
      </div>
      <div className="translation-heading">
        <label htmlFor="publishing-translation">中文译文</label>
        {translationStale && <span>生成时译文，原评论已编辑</span>}
      </div>
      <textarea
        id="publishing-translation"
        value={session.generated?.translationZh ?? ''}
        readOnly
        placeholder="仅用于审核，不会填入网页"
      />
      <p className="publishing-note">
        中文译文只读，且永远不会写入目标网页。
      </p>
      {hasWebsite ? (
        <p className="link-placement-preview">
          表单 {session.analysis.formCount} 个 · 链接写入 Website 字段
        </p>
      ) : (
        <>
          <p className="link-placement-preview">
            表单 {session.analysis.formCount} 个 · 当前没有 Website 字段
          </p>
          <label className="publishing-switch">
            <input
              type="checkbox"
              checked={embedBodyLink}
              onChange={(event) => onEmbedBodyLinkChange(event.target.checked)}
            />
            <span>在正文中加入一个锚链接（默认关闭）</span>
          </label>
        </>
      )}
    </article>
  );
}

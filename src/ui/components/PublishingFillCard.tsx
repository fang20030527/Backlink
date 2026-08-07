import type { PublishingSession } from '../../publishing/workbench';

const UNAVAILABLE_REASONS: Record<string, string> = {
  no_comment_form: '未检测到评论表单；评论仍可生成并人工使用。',
  comments_closed: '页面评论已关闭，无法自动填充。',
  login_required: '评论需要登录，无法自动填充。',
  unsupported_form: '评论表单字段暂不支持自动填充。',
  cross_origin_iframe: '评论表单位于跨域区域，暂不支持自动填充。',
  no_website_field: '评论表单字段暂不支持自动填充。',
  consent_required: '页面需要先处理同意提示，暂时无法自动填充。',
};

function unavailableReason(session: PublishingSession): string {
  return UNAVAILABLE_REASONS[session.analysis.skipReason]
    ?? '当前页面的评论表单暂不支持自动填充。';
}

export function PublishingFillCard({
  session,
  canFill,
  busy,
  embedBodyLink,
  onEmbedBodyLinkChange,
  onFill,
}: {
  session: PublishingSession;
  canFill: boolean;
  busy: boolean;
  embedBodyLink: boolean;
  onEmbedBodyLinkChange(value: boolean): void;
  onFill(): void;
}) {
  const fillAvailable = Boolean(
    session.analysis.publishable && session.analysis.form,
  );
  const hasWebsite = Boolean(session.analysis.form?.selectors.website);

  return (
    <article className="publishing-card publishing-fill-card">
      <div className="publishing-card__head">
        <div>
          <span className="eyebrow">阶段二 · Autofill</span>
          <h2>自动填充</h2>
        </div>
        <span className={`capability-badge ${
          fillAvailable
            ? 'capability-badge--available'
            : 'capability-badge--unavailable'
        }`}>
          {fillAvailable ? '自动填充可用' : '自动填充暂不可用'}
        </span>
      </div>

      {fillAvailable ? (
        <>
          <p className="link-placement-preview">
            {hasWebsite
              ? `表单 ${session.analysis.formCount} 个 · 链接写入 Website 字段`
              : `表单 ${session.analysis.formCount} 个 · 当前没有 Website 字段`}
          </p>
          {!hasWebsite && (
            <label className="publishing-switch">
              <input
                type="checkbox"
                checked={embedBodyLink}
                onChange={(event) => onEmbedBodyLinkChange(event.target.checked)}
              />
              <span>在正文中加入一个锚链接（默认关闭）</span>
            </label>
          )}
          <p className="publishing-note">
            点击时会重新检测当前页面和表单；只填入字段，不会提交。
          </p>
        </>
      ) : (
        <p className="publishing-capability-reason">
          {unavailableReason(session)}
        </p>
      )}

      <button
        className="button button--primary publishing-fill-button"
        type="button"
        disabled={!canFill}
        onClick={onFill}
      >
        {busy ? '正在重新检测表单…' : '自动填充'}
      </button>
    </article>
  );
}

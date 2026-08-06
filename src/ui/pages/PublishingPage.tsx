import { useEffect, useState } from 'react';
import { validateReviewedComment } from '../../ai/quality';
import type {
  PublishingWorkbenchSnapshot,
} from '../../platform/publishing-workbench-controller';
import type { UiApi, UiOverviewSnapshot } from '../api';
import { PublishingCommentCard } from '../components/PublishingCommentCard';
import { PublishingProjectPicker } from '../components/PublishingProjectPicker';
import { PublishingSourceCard } from '../components/PublishingSourceCard';
import { AuditPage } from './AuditPage';

function messageFor(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : String(reason);
  const known: Record<string, string> = {
    project_incomplete: '项目资料不完整，请先补齐五项。',
    ai_not_configured: '请先在设置中配置 AI。',
    candidate_permission_missing: '请授权当前目标站点后重试。',
    target_document_unavailable: '目标页面仍在加载或暂时无法读取，请刷新页面后重试。',
    target_tab_missing: '找不到目标标签页，请回到网页后重新识别。',
    target_document_changed: '页面内容或表单已变化，请重新提取。',
    profile_changed: '项目资料已变化，请重新选择并生成。',
    publishing_session_changed: '发布会话已变化，请重新识别页面后再生成。',
    rollback_failed: '填表失败且未完全回滚，请人工检查页面。',
    fill_failed: '填表失败，已回滚全部字段。',
    'Failed to fetch': '无法连接 AI 服务，请检查网络或 Base URL 后重试。',
  };
  if (message.startsWith('AI comment failed quality checks:')) {
    return 'AI 已返回内容，但连续生成结果均未通过评论质量检查，请重试。';
  }
  if (
    /Receiving end does not exist|Could not establish connection|message port closed/iu
      .test(message)
  ) {
    return '页面识别脚本暂时未连接，请稍后重试识别当前页面。';
  }
  return known[message] ?? (message || '操作失败');
}

function isSuccessFeedback(feedback: string): boolean {
  return feedback.startsWith('已') || feedback.startsWith('评论已');
}

export function PublishingPage({
  api,
  snapshot,
  entryRequest,
  onChanged,
}: {
  api: UiApi;
  snapshot: UiOverviewSnapshot;
  entryRequest?: Promise<PublishingWorkbenchSnapshot> | null;
  onChanged(): Promise<void>;
}) {
  const [workbench, setWorkbench] =
    useState<PublishingWorkbenchSnapshot | null>(null);
  const [mode, setMode] = useState<'queue' | 'current_tab'>('current_tab');
  const [articleText, setArticleText] = useState('');
  const [projectId, setProjectId] = useState(snapshot.activeProjectId);
  const [reviewedComment, setReviewedComment] = useState('');
  const [embedBodyLink, setEmbedBodyLink] = useState(false);
  const [busy, setBusy] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    let active = true;
    if (entryRequest) setBusy('extract');
    const request = entryRequest ?? api.getPublishingWorkbench();
    void request.then((value) => {
      if (active) setWorkbench(value);
    }).catch((reason: unknown) => {
      if (active) setFeedback(messageFor(reason));
    }).finally(() => {
      if (active && entryRequest) setBusy('');
    });
    return () => {
      active = false;
    };
  }, [api, entryRequest]);

  useEffect(() => {
    const session = workbench?.active;
    if (!session) return;
    setArticleText(session.editedArticleText);
    setProjectId(session.projectId);
    setReviewedComment(session.reviewedComment);
    setEmbedBodyLink(session.embedBodyLink);
  }, [workbench?.active?.id, workbench?.active?.updatedAt]);

  async function run(
    name: string,
    action: () => Promise<PublishingWorkbenchSnapshot>,
    success = '',
  ): Promise<void> {
    try {
      setBusy(name);
      setFeedback('');
      const next = await action();
      setWorkbench(next);
      if (success) setFeedback(success);
    } catch (reason) {
      setFeedback(messageFor(reason));
    } finally {
      setBusy('');
    }
  }

  async function generate(): Promise<PublishingWorkbenchSnapshot> {
    const session = workbench?.active;
    if (!session) throw new Error('请先提取页面');
    await api.savePublishingDraft({
      sessionId: session.id,
      articleText,
      projectId,
      embedBodyLink,
    });
    return api.generatePublishingComment(session.id);
  }

  const session = workbench?.active ?? null;
  const draftDirty = Boolean(session && (
    articleText !== session.editedArticleText
    || projectId !== session.projectId
    || embedBodyLink !== session.embedBodyLink
  ));
  const selectedProjectComplete = snapshot.projects.some((project) => (
    project.id === projectId && project.valid && !project.needsAnchor
  ));
  const reviewedQuality = session
    ? validateReviewedComment(reviewedComment, session.analysis)
    : null;
  const canGenerate = Boolean(
    session
    && articleText.trim()
    && selectedProjectComplete
    && !busy,
  );
  const canFill = Boolean(
    session?.generated
    && session.status === 'review'
    && reviewedQuality?.ok
    && !draftDirty
    && !busy,
  );

  return (
    <section className="page page--publishing" aria-labelledby="publishing-title">
      <header className="masthead">
        <div>
          <span className="eyebrow">Semi-automatic publishing</span>
          <h1 id="publishing-title">评论发布</h1>
        </div>
        {session?.sourceMode === 'queue' && (
          <span className="counter">
            {workbench?.queuePosition ?? 0} / {workbench?.queueTotal ?? 0}
          </span>
        )}
      </header>

      <div className="publishing-mode" role="group" aria-label="发布来源">
        <button
          type="button"
          aria-pressed={mode === 'current_tab'}
          onClick={() => {
            setMode('current_tab');
            setFeedback('');
          }}
        >
          当前页面
        </button>
        <button
          type="button"
          aria-pressed={mode === 'queue'}
          onClick={() => {
            setMode('queue');
            setFeedback('');
          }}
        >
          采集队列
        </button>
      </div>

      <p className="section-note">
        提取页面、生成评论并自动填入表单；验证码和最终提交仍由你确认。
      </p>

      {(!session || session.sourceMode !== mode) && (
        <button
          className="button button--primary publishing-extract"
          type="button"
          disabled={Boolean(busy)}
          onClick={() => void run(
            'extract',
            mode === 'queue'
              ? () => api.prepareNextPublishingQueue()
              : () => api.extractCurrentPublishingTab(),
          )}
        >
          {mode === 'queue' ? '提取队列下一条' : '识别当前页面'}
        </button>
      )}

      {!workbench && !feedback && (
        <p className="empty-copy">正在读取发布工作台…</p>
      )}
      {workbench && !session && (
        <p className="empty-copy">
          {mode === 'queue'
            ? '队列中没有待处理页面。'
            : busy === 'extract'
              ? '正在识别当前页面…'
              : '当前页面识别失败，请点击上方按钮重试。'}
        </p>
      )}

      {session && session.sourceMode === mode && (
        <div className="publishing-workbench">
          <PublishingSourceCard
            session={session}
            articleText={articleText}
            onArticleTextChange={(value) => {
              setArticleText(value);
            }}
          />
          <PublishingProjectPicker
            projects={snapshot.projects}
            selectedId={projectId}
            onSelect={(value) => {
              setProjectId(value);
            }}
          />
          <PublishingCommentCard
            session={session}
            reviewedComment={reviewedComment}
            onReviewedCommentChange={setReviewedComment}
            embedBodyLink={embedBodyLink}
            onEmbedBodyLinkChange={(value) => {
              setEmbedBodyLink(value);
            }}
          />
          <div className="publishing-secondary-actions" aria-label="当前页面操作">
            {session.sourceMode === 'current_tab' && (
              <button
                className="button button--ghost"
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void run(
                  'extract',
                  () => api.extractCurrentPublishingTab(),
                  '已重新识别当前页面',
                )}
              >
                重新识别
              </button>
            )}
            {session.sourceMode === 'queue' && (
              <button
                className="button button--ghost"
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void run(
                  'skip',
                  () => api.skipPublishingSession(session.id),
                  '已跳过当前页面',
                )}
              >
                跳过
              </button>
            )}
            {session.sourceMode === 'queue' && session.status === 'filled' && (
              <button
                className="button button--ghost"
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void run(
                  'next',
                  () => api.prepareNextPublishingQueue(),
                  '已进入下一条',
                )}
              >
                下一条
              </button>
            )}
          </div>
          {draftDirty && session.generated && (
            <p className="action-feedback action-feedback--error" role="status">
              页面正文、项目或链接方式已变化，请重新生成评论。
            </p>
          )}
          {session.status === 'filled' && (
            <p className="action-feedback action-feedback--success" role="status">
              已自动填入 {session.analysis.formCount} 个表单，尚未提交。
              请在目标页面人工检查。
            </p>
          )}
          <div
            className="publishing-actions"
            role="group"
            aria-label="发布快捷操作"
          >
            <button
              className="button button--generate"
              type="button"
              disabled={!canGenerate}
              onClick={() => void run(
                'generate',
                generate,
                '评论已生成，请人工审核',
              )}
            >
              {busy === 'generate'
                ? '生成中…'
                : session.generated ? '重新生成评论' : '生成评论'}
            </button>
            <button
              className="button button--primary"
              type="button"
              disabled={!canFill}
              onClick={() => void run(
                'fill',
                () => api.fillPublishingSession({
                  sessionId: session.id,
                  reviewedComment,
                }),
                '已填入，尚未提交',
              )}
            >
              {busy === 'fill' ? '填充中…' : '自动填充'}
            </button>
            <span className="publishing-form-status">
              {session.status === 'filled'
                ? `已填入 ${session.analysis.formCount} 个表单 · 尚未提交`
                : `已识别 ${session.analysis.formCount} 个表单 · 只填入，不提交`}
            </span>
            {feedback && (
              <p
                className={`action-feedback publishing-action-feedback ${
                  isSuccessFeedback(feedback)
                    ? 'action-feedback--success'
                    : 'action-feedback--error'
                }`}
                role={isSuccessFeedback(feedback) ? 'status' : 'alert'}
              >
                {feedback}
              </p>
            )}
          </div>
        </div>
      )}

      {feedback && (!session || session.sourceMode !== mode) && (
        <p
          className={`action-feedback ${
            isSuccessFeedback(feedback)
              ? 'action-feedback--success'
              : 'action-feedback--error'
          }`}
          role={isSuccessFeedback(feedback) ? 'status' : 'alert'}
        >
          {feedback}
        </p>
      )}
      {snapshot.publishing.auditCount > 0 && (
        <details className="publishing-legacy-reviews">
          <summary>
            历史待审核记录 {snapshot.publishing.auditCount} 条
          </summary>
          <p className="section-note">
            旧版本已生成的记录不会丢失；处理完后请继续使用上方工作台。
          </p>
          <AuditPage api={api} onChanged={onChanged} />
        </details>
      )}
    </section>
  );
}

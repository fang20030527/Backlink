import { validateReviewedComment } from '../ai/quality';
import { publishingCandidateProbePolicy } from '../candidate/analyze';
import type { AnalyzedCandidate } from '../candidate/contracts';
import type { BacklinkQueueRow, QueueStatus } from '../core/models';
import {
  isCompleteProjectProfile,
  type ProjectRecord,
} from '../projects/profile';
import {
  selectPublishingProject,
  setPublishingEmbedBodyLink,
  setPublishingGeneratedComment,
  setPublishingReviewedComment,
  updatePublishingArticleText,
  type PublishingDraftInput,
  type PublishingSession,
  type PublishingWorkspaceState,
} from '../publishing/workbench';
import type {
  ResolvedWorkflowStores,
  WorkflowStoreProvider,
} from '../storage/contracts';
import type {
  AiRuntimeSettings,
  CommentGenerator,
} from '../workflow/comment-generator';
import { renderFillValues } from '../workflow/final-comment';
import type { CandidateTabGateway } from './candidate-tab';
import type { PublishingSessionStore } from './publishing-session-store';
import type { AppSettings, SettingsStore } from './settings';

export interface PublishingWorkbenchSnapshot {
  active: PublishingSession | null;
  queuePosition: number;
  queueTotal: number;
}

interface PublishingWorkbenchControllerOptions {
  instanceId: string;
  settings: Pick<SettingsStore, 'getAppSettings' | 'getProjectRecord'>;
  stores: Pick<WorkflowStoreProvider, 'forSettings' | 'forRef'>;
  sessions: Pick<PublishingSessionStore, 'get' | 'save'>;
  candidate: Pick<
    CandidateTabGateway,
    'analyze' | 'analyzeExisting' | 'inspectBound' | 'focusAndFill'
  >;
  comments: Pick<CommentGenerator, 'generateBilingual'>;
  clock?: () => Date;
  createId?: () => string;
}

function aiSettings(app: AppSettings): AiRuntimeSettings {
  return {
    provider: app.aiProvider,
    model: app.aiModel,
    baseUrl: app.aiBaseUrl,
    apiKey: app.aiApiKey,
  };
}

function activeSession(
  state: PublishingWorkspaceState,
): PublishingSession | null {
  return state.sessions.find(({ id }) => id === state.activeSessionId) ?? null;
}

function replaceSession(
  state: PublishingWorkspaceState,
  session: PublishingSession,
): PublishingWorkspaceState {
  return {
    ...state,
    activeSessionId: session.id,
    sessions: [
      session,
      ...state.sessions.filter(({ id }) => id !== session.id),
    ],
  };
}

function withoutCurrentTabSessions(
  state: PublishingWorkspaceState,
): PublishingWorkspaceState {
  const sessions = state.sessions.filter(
    ({ sourceMode }) => sourceMode !== 'current_tab',
  );
  const activeSessionId = sessions.some(
    ({ id }) => id === state.activeSessionId,
  )
    ? state.activeSessionId
    : sessions[0]?.id ?? '';
  return {
    ...state,
    activeSessionId,
    sessions,
  };
}

function hasReadablePageContent(analysis: AnalyzedCandidate): boolean {
  return Boolean(
    analysis.text.trim()
    && analysis.pageIdentity.articleFingerprint,
  );
}

function requireSession(
  state: PublishingWorkspaceState,
  sessionId: string,
): PublishingSession {
  const session = state.sessions.find(({ id }) => id === sessionId);
  if (!session) throw new Error('publishing_session_missing');
  return session;
}

function assertFillSessionUnchanged(
  current: PublishingSession,
  expected: PublishingSession,
): void {
  if (
    !current.generated
    || current.status !== 'review'
    || current.reviewedComment !== expected.reviewedComment
    || current.editedArticleText !== expected.editedArticleText
    || current.projectId !== expected.projectId
    || current.profileRevision !== expected.profileRevision
    || current.embedBodyLink !== expected.embedBodyLink
  ) {
    throw new Error('publishing_session_changed');
  }
}

export class PublishingWorkbenchController {
  private readonly clock: () => Date;
  private readonly createId: () => string;
  private readonly generationRequests =
    new Map<string, Promise<PublishingWorkbenchSnapshot>>();

  constructor(private readonly options: PublishingWorkbenchControllerOptions) {
    this.clock = options.clock ?? (() => new Date());
    this.createId = options.createId ?? (() => crypto.randomUUID());
  }

  async snapshot(): Promise<PublishingWorkbenchSnapshot> {
    return this.snapshotFor(await this.options.sessions.get());
  }

  async nextQueueTarget(): Promise<{ url: string } | null> {
    const { app, project } = await this.requireActiveContext();
    const resolved = await this.options.stores.forSettings(app);
    const next = (await resolved.stores.queue.list()).find((row) => (
      row.projectId === project.profile.id && row.status === 'pending'
    ));
    return next ? { url: next.url } : null;
  }

  async prepareNextQueue(): Promise<PublishingWorkbenchSnapshot> {
    const { app, project } = await this.requireActiveContext();
    const resolved = await this.options.stores.forSettings(app);
    const claimedAt = this.clock();
    const task = await resolved.stores.queue.claimNext(
      this.options.instanceId,
      claimedAt,
      project.profile.id,
    );
    if (!task) return this.snapshot();
    await resolved.stores.queue.transition(
      task.id,
      'claimed',
      'processing',
      { expectedClaimedBy: this.options.instanceId },
      claimedAt,
    );
    try {
      const analysis = await this.options.candidate.analyze(
        task.url,
        publishingCandidateProbePolicy(claimedAt.toISOString()),
      );
      if (!hasReadablePageContent(analysis)) {
        await resolved.stores.queue.transition(
          task.id,
          'processing',
          'skipped',
          {
            skipReason: 'page_error',
            claimedBy: '',
            leaseUntil: '',
            expectedClaimedBy: this.options.instanceId,
          },
          this.clock(),
        );
        return this.snapshot();
      }
      const session = this.createSession({
        sourceMode: 'queue',
        queueId: task.id,
        storeRef: resolved.ref,
        project,
        analysis,
      });
      const state = replaceSession(await this.options.sessions.get(), session);
      await this.options.sessions.save(state);
      return this.snapshotFor(state);
    } catch (reason) {
      await resolved.stores.queue.transition(
        task.id,
        'processing',
        'pending',
        {
          claimedBy: '',
          leaseUntil: '',
          expectedClaimedBy: this.options.instanceId,
        },
        this.clock(),
      ).catch(() => undefined);
      throw reason;
    }
  }

  async extractCurrentTab(
    tabId: number,
  ): Promise<PublishingWorkbenchSnapshot> {
    if (!Number.isInteger(tabId) || tabId < 0) throw new Error('invalid_tab_id');
    const cleared = withoutCurrentTabSessions(
      await this.options.sessions.get(),
    );
    await this.options.sessions.save(cleared);
    const { project } = await this.requireActiveContext();
    const extractedAt = this.clock();
    const analysis = await this.options.candidate.analyzeExisting(
      tabId,
      publishingCandidateProbePolicy(extractedAt.toISOString()),
    );
    if (!hasReadablePageContent(analysis)) throw new Error('page_content_empty');
    const session = this.createSession({
      sourceMode: 'current_tab',
      queueId: '',
      storeRef: null,
      project,
      analysis,
    });
    const latest = withoutCurrentTabSessions(
      await this.options.sessions.get(),
    );
    const state = replaceSession(latest, session);
    await this.options.sessions.save(state);
    return this.snapshotFor(state);
  }

  async clearCurrentTabs(): Promise<PublishingWorkbenchSnapshot> {
    const state = withoutCurrentTabSessions(
      await this.options.sessions.get(),
    );
    await this.options.sessions.save(state);
    return this.snapshotFor(state);
  }

  async saveDraft(
    input: PublishingDraftInput,
  ): Promise<PublishingWorkbenchSnapshot> {
    const state = await this.options.sessions.get();
    let session = requireSession(state, input.sessionId);
    const project = await this.requireProject(input.projectId);
    const updatedAt = this.clock().toISOString();
    session = updatePublishingArticleText(
      session,
      input.articleText,
      updatedAt,
    );
    session = selectPublishingProject(
      session,
      project.profile.id,
      project.profile.profileRevision,
      updatedAt,
    );
    const embedBodyLink = session.analysis.form?.selectors.website
      ? false
      : input.embedBodyLink;
    session = setPublishingEmbedBodyLink(
      session,
      embedBodyLink,
      updatedAt,
    );
    const next = replaceSession(state, session);
    await this.options.sessions.save(next);
    return this.snapshotFor(next);
  }

  generate(sessionId: string): Promise<PublishingWorkbenchSnapshot> {
    const pending = this.generationRequests.get(sessionId);
    if (pending) return pending;
    const request = this.generateOnce(sessionId).finally(() => {
      if (this.generationRequests.get(sessionId) === request) {
        this.generationRequests.delete(sessionId);
      }
    });
    this.generationRequests.set(sessionId, request);
    return request;
  }

  private async generateOnce(
    sessionId: string,
  ): Promise<PublishingWorkbenchSnapshot> {
    const state = await this.options.sessions.get();
    const session = requireSession(state, sessionId);
    const [project, app] = await Promise.all([
      this.requireProject(session.projectId),
      this.options.settings.getAppSettings(),
    ]);
    this.assertProjectRevision(session, project);
    if (!session.editedArticleText.trim()) throw new Error('article_text_empty');
    const generating: PublishingSession = {
      ...session,
      status: 'generating',
      errorCode: '',
      updatedAt: this.clock().toISOString(),
    };
    await this.options.sessions.save(replaceSession(state, generating));
    try {
      const task = session.queueId
        ? await this.requireQueueTask(session, ['processing', 'filled'])
        : null;
      const generated = await this.options.comments.generateBilingual(
        task,
        session.analysis,
        project.profile,
        aiSettings(app),
        session.editedArticleText,
      );
      const latest = await this.options.sessions.get();
      const current = requireSession(latest, sessionId);
      if (
        current.status !== 'generating'
        || current.editedArticleText !== generating.editedArticleText
        || current.projectId !== generating.projectId
        || current.profileRevision !== generating.profileRevision
        || current.embedBodyLink !== generating.embedBodyLink
      ) throw new Error('publishing_session_changed');
      const reviewed = setPublishingGeneratedComment(
        current,
        generated,
        this.clock().toISOString(),
      );
      const next = replaceSession(latest, reviewed);
      await this.options.sessions.save(next);
      if (task?.status === 'processing') {
        const resolved = await this.resolveSessionStore(session);
        await resolved.stores.queue.transition(
          task.id,
          'processing',
          'filled',
          {
            claimedBy: '',
            leaseUntil: '',
            expectedClaimedBy: this.options.instanceId,
          },
          this.clock(),
        );
      }
      return this.snapshotFor(next);
    } catch (reason) {
      const latest = await this.options.sessions.get();
      const current = latest.sessions.find(({ id }) => id === sessionId);
      if (current?.status === 'generating') {
        const errored: PublishingSession = {
          ...current,
          status: 'error',
          errorCode: reason instanceof Error ? reason.message : String(reason),
          updatedAt: this.clock().toISOString(),
        };
        await this.options.sessions.save(replaceSession(latest, errored));
      }
      throw reason;
    }
  }

  async fill(input: {
    sessionId: string;
    reviewedComment: string;
  }): Promise<PublishingWorkbenchSnapshot> {
    const state = await this.options.sessions.get();
    let session = requireSession(state, input.sessionId);
    if (!session.generated || session.status !== 'review') {
      throw new Error('comment_not_ready');
    }
    const project = await this.requireProject(session.projectId);
    this.assertProjectRevision(session, project);
    session = setPublishingReviewedComment(
      session,
      input.reviewedComment,
      this.clock().toISOString(),
    );
    const reviewedState = replaceSession(state, session);
    await this.options.sessions.save(reviewedState);
    const quality = validateReviewedComment(
      session.reviewedComment,
      session.analysis,
    );
    if (!quality.ok) throw new Error(`comment_invalid:${quality.code}`);
    const liveAnalysis = await this.options.candidate.inspectBound(
      session.tabId,
      session.analysis.pageIdentity,
    );
    const analyzed: AnalyzedCandidate = {
      ...liveAnalysis,
      tabId: session.tabId,
      requestedUrl: session.requestedUrl,
    };
    const latest = await this.options.sessions.get();
    const current = requireSession(latest, input.sessionId);
    assertFillSessionUnchanged(current, session);
    session = {
      ...current,
      analysis: analyzed,
      errorCode: '',
      updatedAt: this.clock().toISOString(),
    };
    const capabilityState = replaceSession(latest, session);
    await this.options.sessions.save(capabilityState);
    if (!analyzed.publishable || !analyzed.form) {
      throw new Error('form_changed');
    }
    if (session.queueId) {
      await this.requireQueueTask(session, ['filled']);
    }
    const linkPlacement = analyzed.form.selectors.website
      ? 'website_field'
      : 'body_link_fallback';
    const values = renderFillValues({
      commentBody: session.reviewedComment,
      profile: project.profile,
      form: analyzed.form,
      linkPlacement,
      embedBodyLink: session.embedBodyLink,
    });
    await this.options.candidate.focusAndFill({
      tabId: session.tabId,
      identity: analyzed.pageIdentity,
      values,
      submittedComment: values.comment,
      expectedLinkUrl: session.embedBodyLink || values.website
        ? project.profile.url
        : '',
    });
    const filled: PublishingSession = {
      ...session,
      status: 'filled',
      errorCode: '',
      updatedAt: this.clock().toISOString(),
    };
    const next = replaceSession(capabilityState, filled);
    await this.options.sessions.save(next);
    return this.snapshotFor(next);
  }

  async skip(sessionId: string): Promise<PublishingWorkbenchSnapshot> {
    const state = await this.options.sessions.get();
    const session = requireSession(state, sessionId);
    if (session.queueId) {
      const task = await this.requireQueueTask(session, ['processing', 'filled']);
      const resolved = await this.resolveSessionStore(session);
      await resolved.stores.queue.transition(
        task.id,
        task.status,
        'skipped',
        {
          skipReason: 'user_skipped',
          claimedBy: '',
          leaseUntil: '',
          ...(task.claimedBy
            ? { expectedClaimedBy: task.claimedBy }
            : {}),
        },
        this.clock(),
      );
    }
    const sessions = state.sessions.filter(({ id }) => id !== sessionId);
    const next: PublishingWorkspaceState = {
      ...state,
      activeSessionId: sessions[0]?.id ?? '',
      sessions,
    };
    await this.options.sessions.save(next);
    return this.snapshotFor(next);
  }

  async activate(sessionId: string): Promise<PublishingWorkbenchSnapshot> {
    const state = await this.options.sessions.get();
    requireSession(state, sessionId);
    const next = { ...state, activeSessionId: sessionId };
    await this.options.sessions.save(next);
    return this.snapshotFor(next);
  }

  private createSession(input: {
    sourceMode: PublishingSession['sourceMode'];
    queueId: string;
    storeRef: PublishingSession['storeRef'];
    project: ProjectRecord & { valid: true };
    analysis: AnalyzedCandidate;
  }): PublishingSession {
    const updatedAt = this.clock().toISOString();
    return {
      schemaVersion: 1,
      id: this.createId(),
      sourceMode: input.sourceMode,
      queueId: input.queueId,
      storeRef: input.storeRef,
      projectId: input.project.profile.id,
      profileRevision: input.project.profile.profileRevision,
      tabId: input.analysis.tabId,
      requestedUrl: input.analysis.requestedUrl,
      analysis: input.analysis,
      editedArticleText: input.analysis.text.slice(0, 4_000),
      generated: null,
      reviewedComment: '',
      embedBodyLink: false,
      status: 'extracted',
      errorCode: '',
      updatedAt,
    };
  }

  private async requireActiveContext(): Promise<{
    app: AppSettings;
    project: ProjectRecord & { valid: true };
  }> {
    const app = await this.options.settings.getAppSettings();
    const project = await this.requireProject(app.activeProjectId);
    return { app, project };
  }

  private async requireProject(
    projectId: string,
  ): Promise<ProjectRecord & { valid: true }> {
    const project = await this.options.settings.getProjectRecord(projectId);
    if (!isCompleteProjectProfile(project)) throw new Error('project_incomplete');
    return project;
  }

  private assertProjectRevision(
    session: PublishingSession,
    project: ProjectRecord & { valid: true },
  ): void {
    if (project.profile.profileRevision !== session.profileRevision) {
      throw new Error('profile_changed');
    }
  }

  private async resolveSessionStore(
    session: PublishingSession,
  ): Promise<ResolvedWorkflowStores> {
    if (!session.storeRef) throw new Error('storage_context_unavailable');
    return this.options.stores.forRef(session.storeRef);
  }

  private async requireQueueTask(
    session: PublishingSession,
    statuses: QueueStatus[],
  ): Promise<BacklinkQueueRow> {
    const resolved = await this.resolveSessionStore(session);
    const task = (await resolved.stores.queue.list()).find((row) => (
      row.id === session.queueId
    ));
    if (!task) throw new Error('queue_record_missing');
    if (!statuses.includes(task.status)) {
      throw new Error(`queue_record_state_changed:${task.status}`);
    }
    return task;
  }

  private async snapshotFor(
    state: PublishingWorkspaceState,
  ): Promise<PublishingWorkbenchSnapshot> {
    const active = activeSession(state);
    if (!active?.queueId || !active.storeRef) {
      return { active, queuePosition: 0, queueTotal: 0 };
    }
    try {
      const resolved = await this.options.stores.forRef(active.storeRef);
      const allRows = await resolved.stores.queue.list();
      const queueProjectId = allRows.find(({ id }) => id === active.queueId)
        ?.projectId;
      const rows = allRows
        .filter(({ projectId }) => projectId === queueProjectId)
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
      const index = rows.findIndex(({ id }) => id === active.queueId);
      return {
        active,
        queuePosition: index < 0 ? 0 : index + 1,
        queueTotal: rows.length,
      };
    } catch {
      return { active, queuePosition: 0, queueTotal: 0 };
    }
  }
}

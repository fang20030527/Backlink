import { AiClient } from '../ai/client';
import { validateReviewedComment } from '../ai/quality';
import { stableId } from '../core/ids';
import type {
  BacklinkQueueRow,
  PublishedLogRow,
  QueueStatus,
} from '../core/models';
import { PublishingHandoff } from '../publish/handoff';
import type { SubmissionOutcome } from '../publish/verify';
import { verifySubmission } from '../publish/verify';
import {
  isCompleteProjectProfile,
  profileDigest,
  type ProjectRecord,
} from '../projects/profile';
import type {
  ResolvedWorkflowStores,
  StoreRef,
  WorkflowStoreProvider,
} from '../storage/contracts';
import {
  auditIdentity,
  type AuditRecord,
  type AuditRecordV2,
  type AuditStore,
} from '../workflow/audits';
import { CommentGenerator } from '../workflow/comment-generator';
import { renderFillValues } from '../workflow/final-comment';
import type { CandidateTabGateway } from './candidate-tab';
import type { DiagnosticLog } from './diagnostics';
import type { AppSettings, SettingsStore } from './settings';

interface WorkflowServiceOptions {
  instanceId: string;
  stores: WorkflowStoreProvider;
  settings: SettingsStore;
  audits: AuditStore;
  candidate: CandidateTabGateway;
  diagnostics: DiagnosticLog;
}

interface ConfiguredContext {
  project: ProjectRecord;
  resolved: ResolvedWorkflowStores;
  app: AppSettings;
}

interface CompleteContext extends ConfiguredContext {
  project: ProjectRecord & { valid: true };
}

function statusForSubmissionOutcome(outcome: SubmissionOutcome): QueueStatus {
  switch (outcome.result) {
    case 'published': return 'published';
    case 'pending_moderation': return 'pending_moderation';
    case 'comment_published_link_removed':
      return 'comment_published_link_removed';
    case 'unknown': return 'submission_unknown';
    case 'failed': return 'failed';
  }
}

export class WorkflowService {
  private wakePromise: Promise<void> | null = null;

  constructor(private readonly options: WorkflowServiceOptions) {}

  async queueRows(): Promise<BacklinkQueueRow[]> {
    const configured = await this.configured(false);
    return configured
      ? (await configured.resolved.stores.queue.list()).filter(
        (row) => row.projectId === configured.project.profile.id,
      )
      : [];
  }

  async addLibraryRecordsToQueue(
    ids: string[],
    projectId?: string,
  ): Promise<number> {
    const configured = await this.configured(true);
    if (!configured) throw new Error('storage_context_unavailable');
    const resolvedProjectId = projectId ?? configured.project.profile.id;
    const selected = await this.options.settings.getProjectRecord(resolvedProjectId);
    if (!isCompleteProjectProfile(selected)) throw new Error('project_incomplete');
    return new PublishingHandoff(
      configured.resolved.stores.library,
      configured.resolved.stores.queue,
    ).add(ids, resolvedProjectId);
  }

  wake(): Promise<void> {
    if (this.wakePromise) return this.wakePromise;
    this.wakePromise = this.runWake().finally(() => {
      this.wakePromise = null;
    });
    return this.wakePromise;
  }

  async fill(record: AuditRecord, commentBody: string): Promise<void> {
    if (record.schemaVersion !== 2) throw new Error('audit_requires_regeneration');
    const context = await this.contextForAudit(record, false);
    await this.requireQueueRow(context.resolved, record, ['filled']);
    // Re-read the exact bound document before accepting the human edit. This
    // supplies the current page language and existing comments to the same
    // quality checks used for generated drafts, without persisting third-party
    // comment bodies in the audit record.
    const liveAnalysis = await this.options.candidate.inspectBound(
      record.tabId,
      auditIdentity(record),
    );
    const quality = validateReviewedComment(commentBody, liveAnalysis);
    if (!quality.ok) throw new Error(`comment_invalid:${quality.code}`);
    const reviewedAt = new Date().toISOString();
    const {
      fillReceipt: _previousReceipt,
      submissionBaseline: _previousBaseline,
      verificationReceipt: _previousVerification,
      ...reviewedBase
    } = record;
    const reviewedRecord: AuditRecordV2 = {
      ...reviewedBase,
      commentBody: commentBody.trim(),
      qualityCodes: ['reviewed_quality_passed'],
      updatedAt: reviewedAt,
    };
    // Persist the user's final edit before touching the third-party page so a
    // failed fill never discards their reviewed draft.
    await this.options.audits.save(reviewedRecord);

    // Re-read the project and queue immediately before the page write. This
    // closes the async gap introduced by persisting the reviewed draft.
    const fillContext = await this.contextForAudit(record, false);
    await this.requireQueueRow(fillContext.resolved, record, ['filled']);
    const values = renderFillValues({
      commentBody: reviewedRecord.commentBody,
      profile: fillContext.project.profile,
      form: record.form,
      linkPlacement: record.linkPlacement,
    });
    const expectedLinkUrl = fillContext.project.profile.url;
    const filled = await this.options.candidate.focusAndFill({
      tabId: record.tabId,
      identity: auditIdentity(record),
      values,
      submittedComment: values.comment,
      expectedLinkUrl,
    });
    const filledAt = new Date().toISOString();
    try {
      await this.options.audits.save({
        ...reviewedRecord,
        updatedAt: filledAt,
        fillReceipt: {
          filledAt,
          tabId: record.tabId,
          pageInstanceToken: record.pageInstanceToken,
          finalUrl: record.finalUrl,
          formFingerprint: record.formFingerprint,
          finalCommentDigest: await stableId([values.comment]),
          allFieldsWritten: true,
        },
        submissionBaseline: filled.baseline,
      });
    } catch {
      throw new Error('fill_receipt_persistence_failed');
    }
  }

  async regenerate(record: AuditRecord): Promise<void> {
    const context = record.schemaVersion === 2
      ? await this.contextForAudit(record, true)
      : await this.contextForLegacyAudit(record);
    await this.requireQueueRow(context.resolved, record, ['filled']);
    const requestedUrl = record.requestedUrl;
    const analysis = await this.options.candidate.analyze(requestedUrl, {
      allowBodyLinkFallback: true,
      requireRecentComment: true,
      maxCommentAgeYears: 2,
      now: new Date().toISOString(),
    });
    if (!analysis.publishable || !analysis.form) {
      throw new Error(`candidate_not_publishable:${analysis.skipReason}`);
    }
    const app = context.app;
    const commentBody = await this.commentGenerator().generate(
      this.taskForAudit(record),
      analysis,
      context.project.profile,
      {
        provider: app.aiProvider,
        model: app.aiModel,
        baseUrl: app.aiBaseUrl,
        apiKey: app.aiApiKey,
      },
    );
    const now = new Date().toISOString();
    const refreshed: AuditRecordV2 = {
      schemaVersion: 2,
      id: record.id,
      projectId: record.projectId,
      storeRef: context.resolved.ref,
      profileRevision: context.project.profile.profileRevision,
      profileDigest: await profileDigest(context.project.profile),
      requestedUrl: analysis.requestedUrl,
      finalUrl: analysis.pageIdentity.finalUrl,
      origin: analysis.pageIdentity.origin,
      tabId: analysis.tabId,
      pageInstanceToken: analysis.pageIdentity.pageInstanceToken,
      articleTitle: analysis.title,
      language: analysis.language,
      languageConfidence: analysis.languageConfidence,
      excerpt: analysis.text.slice(0, 1_000),
      articleFingerprint: analysis.pageIdentity.articleFingerprint,
      form: analysis.form,
      formFingerprint: analysis.pageIdentity.formFingerprint,
      linkPlacement: this.requireLinkPlacement(analysis.linkPlacement),
      commentBody,
      qualityCodes: ['generated_quality_passed'],
      createdAt: record.createdAt,
      updatedAt: now,
    };
    await this.options.audits.save(refreshed);
  }

  async skip(record: AuditRecord): Promise<void> {
    const resolved = record.schemaVersion === 2
      ? (await this.contextForAudit(record, false)).resolved
      : await this.resolveLegacyStore(record);
    const row = await this.requireQueueRow(resolved, record, ['filled', 'skipped']);
    if (row.status === 'filled') {
      await resolved.stores.queue.transition(
        record.id,
        'filled',
        'skipped',
        { skipReason: 'user_skipped' },
      );
    }
    // Only remove the audit after the original queue backend confirms the
    // terminal state. Storage failures leave the review recoverable.
    await this.options.audits.remove(record.id);
  }


  async verifyFilled(record: AuditRecord): Promise<SubmissionOutcome> {
    if (record.schemaVersion !== 2) throw new Error('audit_requires_regeneration');
    if (!record.submissionBaseline || !record.fillReceipt) {
      throw new Error('fill_receipt_missing');
    }
    if (
      record.fillReceipt.tabId !== record.tabId
      || record.fillReceipt.pageInstanceToken !== record.pageInstanceToken
      || record.fillReceipt.finalUrl !== record.finalUrl
      || record.fillReceipt.formFingerprint !== record.formFingerprint
    ) throw new Error('fill_receipt_invalid');
    const context = await this.contextForAudit(record, false);
    const values = renderFillValues({
      commentBody: record.commentBody,
      profile: context.project.profile,
      form: record.form,
      linkPlacement: record.linkPlacement,
    });
    if (await stableId([values.comment]) !== record.fillReceipt.finalCommentDigest) {
      throw new Error('fill_receipt_invalid');
    }

    let outcome: SubmissionOutcome;
    let verifiedAt: string;
    let logId: string;
    if (record.verificationReceipt) {
      outcome = {
        result: record.verificationReceipt.result,
        resultUrl: record.verificationReceipt.resultUrl,
      };
      verifiedAt = record.verificationReceipt.verifiedAt;
      logId = record.verificationReceipt.logId;
    } else {
      await this.requireQueueRow(context.resolved, record, ['filled']);
      const after = await this.options.candidate.verifyManualSubmission(
        record.fillReceipt.tabId,
        record.submissionBaseline,
        {
          submittedComment: values.comment,
          expectedLinkUrl: context.project.profile.url,
        },
      );
      outcome = verifySubmission(
        record.submissionBaseline,
        after,
        values.comment,
        context.project.profile.url,
      );
      verifiedAt = new Date().toISOString();
      logId = await stableId([
        record.id,
        record.fillReceipt.filledAt,
        outcome.result,
      ]);
      // Persist the observed result before updating either queue or log. A
      // later storage failure can then resume deterministically without
      // re-observing the page or inventing a different outcome.
      await this.options.audits.save({
        ...record,
        updatedAt: verifiedAt,
        verificationReceipt: {
          verifiedAt,
          logId,
          result: outcome.result,
          resultUrl: outcome.resultUrl,
        },
      });
    }

    const status = statusForSubmissionOutcome(outcome);
    const row = await this.requireQueueRow(
      context.resolved,
      record,
      ['filled', status],
    );
    if (row.status === 'filled') {
      await context.resolved.stores.queue.transition(
        record.id,
        'filled',
        status,
        {},
        new Date(verifiedAt),
      );
    }

    const log: PublishedLogRow = {
      id: logId,
      queueId: record.id,
      projectId: record.projectId,
      url: record.finalUrl,
      mode: 'manual',
      comment: values.comment,
      submittedAt: verifiedAt,
      result: outcome.result,
      resultUrl: outcome.resultUrl,
    };
    // Local and Sheets append implementations are idempotent by log ID. This
    // permits retry after an ambiguous persistence error without duplicate
    // manual verification rows or deleting the recoverable audit too early.
    await context.resolved.stores.logs.append(log);
    await this.options.audits.remove(record.id);
    return outcome;
  }

  private requireLinkPlacement(value: string): 'website_field' | 'body_link_fallback' {
    if (value === 'website_field' || value === 'body_link_fallback') return value;
    throw new Error('form_changed');
  }

  private async runWake(): Promise<void> {
    const configured = await this.configured(true);
    if (!configured) return;
    await this.recoverInterruptedSubmissions(configured);
  }

  private async recoverInterruptedSubmissions(
    configured: ConfiguredContext,
  ): Promise<void> {
    const now = new Date();
    const interrupted = (await configured.resolved.stores.queue.list())
      .filter((row) => (
        row.projectId === configured.project.profile.id
        && row.status === 'submitting'
        && (
          row.claimedBy === this.options.instanceId
          || !row.leaseUntil
          || Number.isNaN(Date.parse(row.leaseUntil))
          || Date.parse(row.leaseUntil) <= now.getTime()
        )
      ));
    for (const row of interrupted) {
      await configured.resolved.stores.queue.transition(
        row.id,
        'submitting',
        'submission_unknown',
        {
          claimedBy: '',
          leaseUntil: '',
          ...(row.claimedBy ? { expectedClaimedBy: row.claimedBy } : {}),
        },
        now,
      );
      await this.options.diagnostics.add(
        'warning',
        'submission_interrupted_no_retry',
        {
          queueId: row.id,
          attemptId: row.submissionAttemptId ?? '',
        },
      );
    }
  }

  private async configured(
    requireComplete: boolean,
  ): Promise<ConfiguredContext | CompleteContext | null> {
    const app = await this.options.settings.getAppSettings();
    if (!app.activeProjectId) return null;
    const project = await this.options.settings.getProjectRecord(app.activeProjectId);
    if (!project) return null;
    if (requireComplete && !isCompleteProjectProfile(project)) {
      throw new Error('project_incomplete');
    }
    const resolved = await this.options.stores.forSettings(app);
    return { project, resolved, app };
  }

  private async contextForAudit(
    record: AuditRecordV2,
    allowProfileChange: boolean,
  ): Promise<CompleteContext> {
    const [project, app, resolved] = await Promise.all([
      this.options.settings.getProjectRecord(record.projectId),
      this.options.settings.getAppSettings(),
      this.options.stores.forRef(record.storeRef),
    ]);
    if (!isCompleteProjectProfile(project)) throw new Error('project_incomplete');
    if (!allowProfileChange) {
      const digest = await profileDigest(project.profile);
      if (
        project.profile.profileRevision !== record.profileRevision
        || digest !== record.profileDigest
      ) throw new Error('profile_changed');
    }
    return { project, resolved, app };
  }

  private async contextForLegacyAudit(
    record: Extract<AuditRecord, { schemaVersion: 1 }>,
  ): Promise<CompleteContext> {
    const [project, app] = await Promise.all([
      this.options.settings.getProjectRecord(record.projectId),
      this.options.settings.getAppSettings(),
    ]);
    if (!isCompleteProjectProfile(project)) throw new Error('project_incomplete');
    return {
      project,
      app,
      resolved: await this.resolveLegacyStore(record, app),
    };
  }

  private async resolveLegacyStore(
    record: Extract<AuditRecord, { schemaVersion: 1 }>,
    suppliedApp?: AppSettings,
  ): Promise<ResolvedWorkflowStores> {
    const app = suppliedApp ?? await this.options.settings.getAppSettings();
    const refs: StoreRef[] = [{ mode: 'local' }];
    if (app.googleConnected && app.spreadsheetId.trim()) {
      refs.push({ mode: 'google', spreadsheetId: app.spreadsheetId.trim() });
    }
    const matches: ResolvedWorkflowStores[] = [];
    for (const ref of refs) {
      try {
        const resolved = await this.options.stores.forRef(ref);
        const row = (await resolved.stores.queue.list()).find((item) => (
          item.id === record.id && item.projectId === record.projectId
        ));
        if (row) matches.push(resolved);
      } catch {
        // A legacy audit has no persisted store reference. Only an exact,
        // unique queue match in an accessible backend is safe to use.
      }
    }
    if (matches.length !== 1) throw new Error('storage_context_unavailable');
    return matches[0]!;
  }

  private async requireQueueRow(
    resolved: ResolvedWorkflowStores,
    record: Pick<AuditRecord, 'id' | 'projectId'>,
    allowedStatuses: QueueStatus[],
  ): Promise<BacklinkQueueRow> {
    const row = (await resolved.stores.queue.list()).find((item) => (
      item.id === record.id && item.projectId === record.projectId
    ));
    if (!row) throw new Error('queue_record_missing');
    if (!allowedStatuses.includes(row.status)) {
      throw new Error(`queue_record_state_changed:${row.status}`);
    }
    return row;
  }

  private commentGenerator(): CommentGenerator {
    return new CommentGenerator(new AiClient());
  }

  private taskForAudit(record: AuditRecord): BacklinkQueueRow {
    return {
      id: record.id,
      projectId: record.projectId,
      url: record.requestedUrl,
      sourceDomain: record.origin,
      sourceType: 'recursive',
      referrerUrl: '',
      pageType: 'blog_comment',
      status: 'filled',
      skipReason: '',
      claimedBy: '',
      leaseUntil: '',
      libraryRecordId: '',
      collectionTaskId: '',
      linkPlacement: '',
      createdAt: record.createdAt,
      updatedAt: record.createdAt,
    };
  }
}

import { z } from 'zod';
import type { AnalyzedCandidate } from '../candidate/contracts';
import type { StoreRef } from '../storage/contracts';
import type { GeneratedComment } from '../workflow/comment-generator';

export type PublishingSourceMode = 'queue' | 'current_tab';

export type PublishingSessionStatus =
  | 'extracted'
  | 'generating'
  | 'review'
  | 'filled'
  | 'error';

export interface PublishingSession {
  schemaVersion: 1;
  id: string;
  sourceMode: PublishingSourceMode;
  queueId: string;
  storeRef: StoreRef | null;
  projectId: string;
  profileRevision: number;
  tabId: number;
  requestedUrl: string;
  analysis: AnalyzedCandidate;
  editedArticleText: string;
  generated: GeneratedComment | null;
  reviewedComment: string;
  embedBodyLink: boolean;
  status: PublishingSessionStatus;
  errorCode: string;
  updatedAt: string;
}

export interface PublishingWorkspaceState {
  schemaVersion: 1;
  activeSessionId: string;
  sessions: PublishingSession[];
}

export interface PublishingDraftInput {
  sessionId: string;
  articleText: string;
  projectId: string;
  embedBodyLink: boolean;
}

const formSchema = z.object({
  adapter: z.enum(['wordpress', 'generic']),
  confidence: z.number(),
  actionUrl: z.string().optional(),
  method: z.enum(['get', 'post']).optional(),
  selectors: z.object({
    author: z.string(),
    email: z.string(),
    website: z.string().nullable(),
    comment: z.string(),
  }).strict(),
}).strict();

const identitySchema = z.object({
  finalUrl: z.string(),
  origin: z.string(),
  pageInstanceToken: z.string(),
  articleFingerprint: z.string(),
  formFingerprint: z.string(),
}).strict();

const analysisSchema = z.object({
  publishable: z.boolean(),
  skipReason: z.string(),
  title: z.string(),
  text: z.string(),
  language: z.string(),
  languageConfidence: z.number(),
  existingComments: z.array(z.string()),
  discoveredDomains: z.array(z.string()),
  latestCommentAt: z.string(),
  warnings: z.array(z.enum([
    'captcha',
    'no_comments',
    'comment_activity_unknown',
    'comments_inactive',
  ])),
  formCount: z.number().int().nonnegative(),
  linkPlacement: z.enum(['', 'website_field', 'body_link_fallback']),
  form: formSchema.nullable(),
  pageIdentity: identitySchema,
  tabId: z.number().int().nonnegative(),
  requestedUrl: z.string(),
}).strict();

const generatedSchema = z.object({
  comment: z.string(),
  translationZh: z.string(),
  language: z.string(),
}).strict();

const storeRefSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('local') }).strict(),
  z.object({
    mode: z.literal('google'),
    spreadsheetId: z.string().min(1),
  }).strict(),
]);

const sessionSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  sourceMode: z.enum(['queue', 'current_tab']),
  queueId: z.string(),
  storeRef: storeRefSchema.nullable(),
  projectId: z.string(),
  profileRevision: z.number().int().nonnegative(),
  tabId: z.number().int().nonnegative(),
  requestedUrl: z.string(),
  analysis: analysisSchema,
  editedArticleText: z.string().max(4_000),
  generated: generatedSchema.nullable(),
  reviewedComment: z.string(),
  embedBodyLink: z.boolean(),
  status: z.enum(['extracted', 'generating', 'review', 'filled', 'error']),
  errorCode: z.string(),
  updatedAt: z.string(),
}).strict();

const workspaceSchema = z.object({
  schemaVersion: z.literal(1),
  activeSessionId: z.string(),
  sessions: z.array(sessionSchema),
}).strict();

export function emptyPublishingWorkspace(): PublishingWorkspaceState {
  return {
    schemaVersion: 1,
    activeSessionId: '',
    sessions: [],
  };
}

export function parsePublishingWorkspace(
  value: unknown,
): PublishingWorkspaceState | null {
  const parsed = workspaceSchema.safeParse(value);
  return parsed.success
    ? parsed.data as PublishingWorkspaceState
    : null;
}

function invalidateGenerated(
  session: PublishingSession,
  updatedAt: string,
): PublishingSession {
  return {
    ...session,
    generated: null,
    reviewedComment: '',
    status: 'extracted',
    errorCode: '',
    updatedAt,
  };
}

export function updatePublishingArticleText(
  session: PublishingSession,
  editedArticleText: string,
  updatedAt: string,
): PublishingSession {
  const bounded = editedArticleText.slice(0, 4_000);
  if (bounded === session.editedArticleText) return session;
  return {
    ...invalidateGenerated(session, updatedAt),
    editedArticleText: bounded,
  };
}

export function selectPublishingProject(
  session: PublishingSession,
  projectId: string,
  profileRevision: number,
  updatedAt: string,
): PublishingSession {
  if (
    projectId === session.projectId
    && profileRevision === session.profileRevision
  ) return session;
  return {
    ...invalidateGenerated(session, updatedAt),
    projectId,
    profileRevision,
  };
}

export function setPublishingEmbedBodyLink(
  session: PublishingSession,
  embedBodyLink: boolean,
  updatedAt: string,
): PublishingSession {
  if (embedBodyLink === session.embedBodyLink) return session;
  return {
    ...invalidateGenerated(session, updatedAt),
    embedBodyLink,
  };
}

export function setPublishingGeneratedComment(
  session: PublishingSession,
  generated: GeneratedComment,
  updatedAt: string,
): PublishingSession {
  return {
    ...session,
    generated,
    reviewedComment: generated.comment,
    status: 'review',
    errorCode: '',
    updatedAt,
  };
}

export function setPublishingReviewedComment(
  session: PublishingSession,
  reviewedComment: string,
  updatedAt: string,
): PublishingSession {
  if (
    session.generated
    && session.generated.language !== 'zh'
    && reviewedComment.trim() === session.generated.translationZh.trim()
  ) {
    throw new Error('translation_is_review_only');
  }
  return {
    ...session,
    reviewedComment,
    status: session.status === 'filled' ? 'review' : session.status,
    errorCode: '',
    updatedAt,
  };
}

export function canFillPublishingSession(
  session: PublishingSession,
): boolean {
  return Boolean(
    session.status === 'review'
    && session.generated
    && session.reviewedComment.trim()
    && session.projectId
    && session.analysis.publishable
    && session.analysis.form,
  );
}

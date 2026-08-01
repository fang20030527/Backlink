import type { AiProvider } from '../ai/providers';

export type LinkPlacement = 'website_field' | 'body_link_fallback';

export type QueueStatus =
  | 'pending'
  | 'claimed'
  | 'processing'
  | 'filled'
  | 'submitting'
  | 'published'
  | 'pending_moderation'
  | 'comment_published_link_removed'
  | 'submission_unknown'
  | 'skipped'
  | 'failed';

export type SkipReason =
  | 'login_required'
  | 'captcha'
  | 'consent_required'
  | 'comments_closed'
  | 'no_comment_form'
  | 'no_website_field'
  | 'unsupported_form'
  | 'page_error'
  | 'user_skipped'
  | 'no_comments'
  | 'comment_activity_unknown'
  | 'comments_inactive';

export type DiscoveryProvider = 'ahrefs' | 'semrush';

export interface BacklinkQueueRow {
  id: string;
  projectId: string;
  url: string;
  sourceDomain: string;
  sourceType: DiscoveryProvider | 'recursive';
  referrerUrl: string;
  pageType: 'unknown' | 'blog_comment' | 'profile' | 'unsupported';
  status: QueueStatus;
  skipReason: SkipReason | '';
  claimedBy: string;
  leaseUntil: string;
  libraryRecordId: string;
  collectionTaskId: string;
  linkPlacement: LinkPlacement | '';
  /** Persisted before an automatic click so a worker restart cannot resubmit. */
  submissionAttemptId?: string;
  submissionStartedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectConfig {
  id: string;
  name: string;
  siteUrl: string;
  siteDescription: string;
  keywords: string[];
  language: string;
  authorName: string;
  authorEmail: string;
  commentStyle: string;
  aiProvider: AiProvider;
  model: string;
  apiBaseUrl: string;
  publishMode: 'manual' | 'automatic';
  allowlistedDomains: string[];
  discoveryProvider: DiscoveryProvider;
  perDomainDelayMs: number;
  globalDelayMs: number;
  collectionMaxRows: number;
  collectionMaxPages: number;
  allowBodyLinkFallback: boolean;
  extraSpamDomainTokens: string[];
}

export interface PublishedLogRow {
  id: string;
  queueId: string;
  projectId: string;
  url: string;
  mode: 'manual' | 'automatic';
  comment: string;
  submittedAt: string;
  result:
    | 'published'
    | 'pending_moderation'
    | 'comment_published_link_removed'
    | 'unknown'
    | 'failed';
  resultUrl: string;
}

export interface DiscoveredDomainRow {
  id: string;
  projectId: string;
  domain: string;
  sourceUrl: string;
  sourceProvider: DiscoveryProvider;
  status: 'new' | 'claimed' | 'processed' | 'skipped';
  skipReason: string;
  claimedBy: string;
  leaseUntil: string;
  discoveredAt: string;
  updatedAt: string;
}

export interface DiagnosticEvent {
  at: string;
  level: 'info' | 'warning' | 'error';
  code: string;
  details: Record<string, string | number | boolean | null>;
}

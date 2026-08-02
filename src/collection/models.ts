import type { LinkPlacement } from '../core/models';

export type CollectionTaskStatus =
  | 'draft'
  | 'collecting'
  | 'paused'
  | 'probing'
  | 'completed'
  | 'needs_attention'
  | 'stopped'
  | 'failed';

export type LibraryState =
  | 'captured'
  | 'filtered_out'
  | 'awaiting_probe'
  | 'eligible'
  | 'ineligible';

export interface CollectionTask {
  id: string;
  buildId?: string;
  projectId: string;
  provider: 'semrush';
  targetDomains: string[];
  currentTargetIndex: number;
  currentPage: number;
  workOrigin: string;
  maxRows: number;
  maxPages: number;
  status: CollectionTaskStatus;
  resumeStatus: 'collecting' | 'probing' | '';
  pauseReason: string;
  capturedCount: number;
  storedCount?: number;
  filteredCount: number;
  eligibleCount: number;
  consecutiveEmptyPages: number;
  createdAt: string;
  updatedAt: string;
}

export interface CapturedSemrushRow {
  sourceUrl: string;
  sourceDomain: string;
  linkType: string;
  activityStatus: string;
  newLostStatus: string;
  authorityScore: number | null;
  followType: string;
  rawMetrics: Record<string, string | number | boolean | null>;
  sourceIndex: number;
}

export interface BacklinkLibraryRecord extends CapturedSemrushRow {
  id: string;
  collectionTaskId: string;
  projectId: string;
  targetDomain: string;
  urlScore: number;
  state: LibraryState;
  filterReason: string;
  dedupeWinnerId: string;
  pageTitle: string;
  commentAdapter: 'wordpress' | 'generic' | '';
  latestCommentAt: string;
  linkPlacement: LinkPlacement | '';
  probedAt: string;
  createdAt: string;
  updatedAt: string;
}

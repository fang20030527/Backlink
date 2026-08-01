import type { LinkPlacement, SkipReason } from '../core/models';

export interface CandidateProbePolicy {
  allowBodyLinkFallback: boolean;
  requireRecentComment: boolean;
  maxCommentAgeYears: number;
  now: string;
}

export interface CommentFormMap {
  adapter: 'wordpress' | 'generic';
  confidence: number;
  /** Legacy saved audits may omit form identity; automatic publishing requires it. */
  actionUrl?: string | undefined;
  method?: 'get' | 'post' | undefined;
  selectors: {
    author: string;
    email: string;
    website: string | null;
    comment: string;
    submit: string;
  };
}

export interface CandidateAnalysis {
  publishable: boolean;
  skipReason: SkipReason | '';
  title: string;
  text: string;
  language: string;
  existingComments: string[];
  discoveredDomains: string[];
  latestCommentAt: string;
  linkPlacement: LinkPlacement | '';
  form: CommentFormMap | null;
}

export interface CommentFormAdapter {
  readonly name: CommentFormMap['adapter'];
  map(document: Document, form: HTMLFormElement): CommentFormMap | null;
}

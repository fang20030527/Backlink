import type { LinkPlacement, SkipReason } from '../core/models';

export type CandidateWarning =
  | 'captcha'
  | 'no_comments'
  | 'comment_activity_unknown'
  | 'comments_inactive';

export interface CandidateProbePolicy {
  allowBodyLinkFallback: boolean;
  requireRecentComment: boolean;
  /** Omitted preserves the strict collection behavior. */
  blockCaptcha?: boolean;
  /** Publishing fills fail closed when more than one public form is present. */
  blockAmbiguousForms?: boolean;
  maxCommentAgeYears: number;
  now: string;
}

export interface FillFormMap {
  adapter: 'wordpress' | 'generic';
  confidence: number;
  actionUrl?: string | undefined;
  method?: 'get' | 'post' | undefined;
  selectors: {
    author: string;
    email: string;
    website: string | null;
    comment: string;
  };
}

export interface CandidatePageIdentity {
  finalUrl: string;
  origin: string;
  pageInstanceToken: string;
  articleFingerprint: string;
  formFingerprint: string;
}

export interface CandidatePageContent {
  title: string;
  text: string;
  language: string;
  languageConfidence: number;
  pageIdentity: CandidatePageIdentity;
}

export interface CandidateAnalysis {
  publishable: boolean;
  skipReason: SkipReason | '';
  title: string;
  text: string;
  language: string;
  languageConfidence: number;
  existingComments: string[];
  discoveredDomains: string[];
  latestCommentAt: string;
  warnings: CandidateWarning[];
  formCount: number;
  linkPlacement: LinkPlacement | '';
  form: FillFormMap | null;
  pageIdentity: CandidatePageIdentity;
}

export interface AnalyzedCandidate extends CandidateAnalysis {
  tabId: number;
  requestedUrl: string;
}

export interface CommentFormAdapter {
  readonly name: FillFormMap['adapter'];
  map(document: Document, form: HTMLFormElement): FillFormMap | null;
}

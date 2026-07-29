import type { SkipReason } from '../core/models';

export interface CommentFormMap {
  adapter: 'wordpress' | 'generic';
  confidence: number;
  selectors: {
    author: string;
    email: string;
    website: string;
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
  form: CommentFormMap | null;
}

export interface CommentFormAdapter {
  readonly name: CommentFormMap['adapter'];
  map(document: Document, form: HTMLFormElement): CommentFormMap | null;
}

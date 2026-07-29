import type { CommentFormAdapter, CommentFormMap } from '../contracts';

const WORDPRESS_SELECTORS = {
  author: '#author',
  email: '#email',
  website: '#url',
  comment: '#comment',
  submit: '#submit',
} as const;

export const wordpressCommentAdapter: CommentFormAdapter = {
  name: 'wordpress',

  map(document, form): CommentFormMap | null {
    if (form.id !== 'commentform') return null;
    const allInsideForm = Object.values(WORDPRESS_SELECTORS)
      .every((selector) => form.querySelector(selector));
    if (!allInsideForm || document.querySelectorAll('#commentform').length !== 1) {
      return null;
    }
    return {
      adapter: 'wordpress',
      confidence: 1,
      selectors: WORDPRESS_SELECTORS,
    };
  },
};

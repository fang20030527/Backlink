import type { CommentFormAdapter, FillFormMap } from '../contracts';

const WORDPRESS_REQUIRED_SELECTORS = {
  author: '#author',
  email: '#email',
  comment: '#comment',
} as const;

export const wordpressCommentAdapter: CommentFormAdapter = {
  name: 'wordpress',

  map(document, form): FillFormMap | null {
    if (form.id !== 'commentform') return null;
    const allInsideForm = Object.values(WORDPRESS_REQUIRED_SELECTORS)
      .every((selector) => form.querySelector(selector));
    if (!allInsideForm || document.querySelectorAll('#commentform').length !== 1) {
      return null;
    }
    return {
      adapter: 'wordpress',
      confidence: 1,
      ...(form.action ? { actionUrl: form.action } : {}),
      method: form.method.toLowerCase() === 'post' ? 'post' : 'get',
      selectors: {
        ...WORDPRESS_REQUIRED_SELECTORS,
        website: form.querySelector('#url') ? '#url' : null,
      },
    };
  },
};

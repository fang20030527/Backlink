import type { CommentFormAdapter, FillFormMap } from '../contracts';

function usable(
  document: Document,
  element: Element | null,
): element is HTMLElement {
  const view = document.defaultView;
  return Boolean(
    view
    && element instanceof view.HTMLElement
    && !element.hidden
    && element.getAttribute('aria-hidden') !== 'true'
    && !(element instanceof view.HTMLInputElement && element.type === 'hidden'),
  );
}

function uniqueSelector(
  document: Document,
  form: HTMLFormElement,
  candidates: string[],
): string | null {
  for (const selector of candidates) {
    const matches = form.querySelectorAll(selector);
    if (matches.length !== 1 || !usable(document, matches[0] ?? null)) continue;
    if (document.querySelectorAll(selector).length === 1) return selector;
  }
  return null;
}

export const genericCommentAdapter: CommentFormAdapter = {
  name: 'generic',

  map(document, form): FillFormMap | null {
    const author = uniqueSelector(document, form, [
      'input[autocomplete="name"]',
      'input[name="author"]',
      'input[name="name"]',
    ]);
    const email = uniqueSelector(document, form, [
      'input[type="email"]',
      'input[autocomplete="email"]',
      'input[name="email"]',
    ]);
    const website = uniqueSelector(document, form, [
      'input[type="url"]',
      'input[autocomplete="url"]',
      'input[name="url"]',
      'input[name="website"]',
    ]);
    const comment = uniqueSelector(document, form, [
      'textarea[name="comment"]',
      'textarea[id*="comment"]',
    ]);

    if (!author || !email || !comment) return null;
    return {
      adapter: 'generic',
      confidence: 0.8,
      ...(form.action ? { actionUrl: form.action } : {}),
      method: form.method.toLowerCase() === 'post' ? 'post' : 'get',
      selectors: { author, email, website, comment },
    };
  },
};

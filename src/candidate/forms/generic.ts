import type { CommentFormAdapter, CommentFormMap } from '../contracts';

function usable(element: Element | null): element is HTMLElement {
  return (
    element instanceof HTMLElement
    && !element.hidden
    && element.getAttribute('aria-hidden') !== 'true'
    && !(element instanceof HTMLInputElement && element.type === 'hidden')
  );
}

function uniqueSelector(
  document: Document,
  form: HTMLFormElement,
  candidates: string[],
): string | null {
  for (const selector of candidates) {
    const matches = form.querySelectorAll(selector);
    if (matches.length !== 1 || !usable(matches[0] ?? null)) continue;
    if (document.querySelectorAll(selector).length === 1) return selector;
  }
  return null;
}

export const genericCommentAdapter: CommentFormAdapter = {
  name: 'generic',

  map(document, form): CommentFormMap | null {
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
    const submit = uniqueSelector(document, form, [
      'button[type="submit"]',
      'input[type="submit"]',
    ]);

    if (!author || !email || !website || !comment || !submit) return null;
    return {
      adapter: 'generic',
      confidence: 0.96,
      selectors: { author, email, website, comment, submit },
    };
  },
};

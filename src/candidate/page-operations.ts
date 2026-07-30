import type { CommentFormMap } from './contracts';

export interface CommentFormValues {
  author: string;
  email: string;
  website: string;
  comment: string;
}

function fillField(
  document: Document,
  selector: string,
  value: string,
): void {
  const element = document.querySelector(selector);
  if (
    !(element instanceof HTMLInputElement)
    && !(element instanceof HTMLTextAreaElement)
  ) {
    throw new Error(`Comment field is missing: ${selector}`);
  }

  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

export function fillCommentForm(
  document: Document,
  form: CommentFormMap,
  values: CommentFormValues,
): void {
  fillField(document, form.selectors.author, values.author);
  fillField(document, form.selectors.email, values.email);
  if (form.selectors.website) {
    fillField(document, form.selectors.website, values.website);
  }
  fillField(document, form.selectors.comment, values.comment);
}

export function clickCommentSubmit(
  document: Document,
  form: CommentFormMap,
): void {
  const element = document.querySelector(form.selectors.submit);
  if (
    !(element instanceof HTMLButtonElement)
    && !(element instanceof HTMLInputElement)
  ) {
    throw new Error(`Comment submit control is missing: ${form.selectors.submit}`);
  }
  element.click();
}

import type { CommentFormMap } from './contracts';

export interface CommentFormValues {
  author: string;
  email: string;
  website: string;
  comment: string;
}

function setNativeValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): void {
  const prototype = element instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  if (!setter) throw new Error('Comment field cannot be updated safely');
  setter.call(element, value);
}

function resolveMappedForm(
  document: Document,
  map: CommentFormMap,
): HTMLFormElement {
  const submit = document.querySelector(map.selectors.submit);
  if (
    !(submit instanceof HTMLButtonElement)
    && !(submit instanceof HTMLInputElement)
  ) {
    throw new Error(`Comment submit control is missing: ${map.selectors.submit}`);
  }
  const form = submit.form;
  if (!form) throw new Error('Comment submit control is no longer inside a form');
  if (map.actionUrl && form.action !== map.actionUrl) {
    throw new Error('Comment form action changed before submission');
  }
  if (map.method && form.method.toLowerCase() !== map.method) {
    throw new Error('Comment form method changed before submission');
  }
  for (const selector of [
    map.selectors.author,
    map.selectors.email,
    map.selectors.website,
    map.selectors.comment,
  ]) {
    if (!selector) continue;
    const field = document.querySelector(selector);
    if (
      !(field instanceof HTMLInputElement)
      && !(field instanceof HTMLTextAreaElement)
    ) {
      throw new Error(`Comment field is missing: ${selector}`);
    }
    if (field.form !== form) {
      throw new Error(`Comment field moved to another form: ${selector}`);
    }
  }
  return form;
}

function fillField(
  form: HTMLFormElement,
  selector: string,
  value: string,
): void {
  const element = form.querySelector(selector);
  if (
    !(element instanceof HTMLInputElement)
    && !(element instanceof HTMLTextAreaElement)
  ) {
    throw new Error(`Comment field is missing: ${selector}`);
  }
  if (element.disabled || element.readOnly) {
    throw new Error(`Comment field is not editable: ${selector}`);
  }

  setNativeValue(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
  if (element.value !== value) {
    throw new Error(`Comment field did not retain its value: ${selector}`);
  }
}

export function fillCommentForm(
  document: Document,
  map: CommentFormMap,
  values: CommentFormValues,
): void {
  const form = resolveMappedForm(document, map);
  fillField(form, map.selectors.author, values.author);
  fillField(form, map.selectors.email, values.email);
  if (map.selectors.website) {
    fillField(form, map.selectors.website, values.website);
  }
  fillField(form, map.selectors.comment, values.comment);
}

export function clickCommentSubmit(
  document: Document,
  map: CommentFormMap,
): void {
  const form = resolveMappedForm(document, map);
  const element = form.querySelector(map.selectors.submit);
  if (
    !(element instanceof HTMLButtonElement)
    && !(element instanceof HTMLInputElement)
  ) {
    throw new Error(`Comment submit control is missing: ${map.selectors.submit}`);
  }
  if (element.disabled) {
    throw new Error(`Comment submit control is disabled: ${map.selectors.submit}`);
  }
  element.click();
}

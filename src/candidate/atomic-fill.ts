import type { FillFormMap } from './contracts';

export interface CommentFormValues {
  author: string;
  email: string;
  website: string;
  comment: string;
}

export type AtomicFillResult =
  | { ok: true }
  | { ok: false; code: 'fill_failed' | 'rollback_failed'; error: string };

type FormField = HTMLInputElement | HTMLTextAreaElement;
interface ResolvedField {
  key: keyof CommentFormValues;
  selector: string;
  field: FormField;
}

function documentWindow(document: Document): Window & typeof globalThis {
  const view = document.defaultView;
  if (!view) throw new Error('Comment document has no active window');
  return view;
}

function isFormField(element: Element): element is FormField {
  const view = documentWindow(element.ownerDocument);
  return element instanceof view.HTMLInputElement
    || element instanceof view.HTMLTextAreaElement;
}

export function fieldIsVisible(field: FormField): boolean {
  const document = field.ownerDocument;
  const view = documentWindow(document);
  if (field.hidden || field.getAttribute('aria-hidden') === 'true') return false;
  if (field instanceof view.HTMLInputElement && field.type === 'hidden') return false;
  const style = view.getComputedStyle(field);
  if (
    style.display === 'none'
    || style.visibility === 'hidden'
    || style.visibility === 'collapse'
    || style.opacity === '0'
    || style.pointerEvents === 'none'
  ) return false;

  // JSDOM and some synthetic documents do not expose layout boxes. When a
  // real box is available, reject zero-sized fields and fields covered at
  // their centre by an unrelated element. Off-viewport fields remain valid:
  // the browser can scroll to them after the user reviews the page.
  const rects = field.getClientRects();
  if (rects.length > 0) {
    const rect = field.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    if (x >= 0 && y >= 0 && x < view.innerWidth && y < view.innerHeight) {
      const top = document.elementFromPoint(x, y);
      if (
        top
        && top !== field
        && !field.contains(top)
        && !top.contains(field)
      ) return false;
    }
  }
  return true;
}

function setNativeValue(field: FormField, value: string): void {
  const view = documentWindow(field.ownerDocument);
  const prototype = field instanceof view.HTMLTextAreaElement
    ? view.HTMLTextAreaElement.prototype
    : view.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  if (!setter) throw new Error('Comment field cannot be updated safely');
  setter.call(field, value);
  field.dispatchEvent(new view.Event('input', { bubbles: true }));
  field.dispatchEvent(new view.Event('change', { bubbles: true }));
}

function resolveField(document: Document, selector: string): FormField {
  const matches = document.querySelectorAll(selector);
  if (matches.length !== 1) {
    throw new Error(`Comment field mapping is no longer unique: ${selector}`);
  }
  const field = matches[0]!;
  if (!isFormField(field)) {
    throw new Error(`Comment field is missing: ${selector}`);
  }
  return field;
}

function normalizeAction(value: string, baseUrl: string): string {
  const url = new URL(value, baseUrl);
  url.hash = '';
  return url.href;
}

function assertFormContext(
  fields: ResolvedField[],
  map: FillFormMap,
): HTMLFormElement {
  const form = fields[0]?.field.form;
  if (!form || !form.isConnected || fields.some(({ field }) => (
    !field.isConnected || field.form !== form
  ))) {
    throw new Error('Comment fields no longer belong to one form');
  }
  const pageUrl = new URL(form.ownerDocument.location.href);
  const liveAction = new URL(form.action, pageUrl);
  if (
    (liveAction.protocol !== 'http:' && liveAction.protocol !== 'https:')
    || liveAction.origin !== pageUrl.origin
  ) {
    throw new Error('Comment form action is not same-Origin HTTP(S)');
  }
  if (
    map.actionUrl
    && normalizeAction(liveAction.href, pageUrl.href)
      !== normalizeAction(map.actionUrl, pageUrl.href)
  ) {
    throw new Error('Comment form action changed');
  }
  if (map.method && form.method.toLowerCase() !== map.method) {
    throw new Error('Comment form method changed');
  }
  for (const { field } of fields) {
    if (!fieldIsVisible(field) || field.disabled || field.readOnly) {
      throw new Error('Comment form contains a hidden or non-editable field');
    }
  }
  return form;
}

function resolveMappedFields(document: Document, map: FillFormMap): ResolvedField[] {
  const mapped = [
    ['author', map.selectors.author],
    ['email', map.selectors.email],
    ...(map.selectors.website
      ? [['website', map.selectors.website] as const]
      : []),
    ['comment', map.selectors.comment],
  ] as Array<[keyof CommentFormValues, string]>;
  const fields = mapped.map(([key, selector]) => ({
    key,
    selector,
    field: resolveField(document, selector),
  }));
  if (new Set(fields.map(({ field }) => field)).size !== fields.length) {
    throw new Error('Comment field mapping contains duplicate fields');
  }
  assertFormContext(fields, map);
  return fields;
}

function assertSameFieldInstances(
  document: Document,
  fields: ResolvedField[],
): void {
  for (const { selector, field } of fields) {
    if (resolveField(document, selector) !== field) {
      throw new Error(`Comment field instance changed: ${selector}`);
    }
  }
}

function verifyValues(
  document: Document,
  fields: ResolvedField[],
  values: CommentFormValues,
  map: FillFormMap,
): void {
  assertSameFieldInstances(document, fields);
  assertFormContext(fields, map);
  for (const { key, field } of fields) {
    if (field.value !== values[key]) {
      throw new Error(`Comment field did not retain its value: ${key}`);
    }
  }
}

export function atomicFill(
  document: Document,
  map: FillFormMap,
  values: CommentFormValues,
): AtomicFillResult {
  let fields: ResolvedField[] = [];
  const originals = new Map<FormField, string>();
  try {
    // Resolve and preflight every field before the first mutation.
    fields = resolveMappedFields(document, map);
    for (const { field } of fields) originals.set(field, field.value);
    for (const { key, selector, field } of fields) {
      setNativeValue(field, values[key]);
      if (resolveField(document, selector) !== field) {
        throw new Error(`Comment field instance changed: ${selector}`);
      }
      if (field.value !== values[key]) {
        throw new Error(`Comment field did not retain its value: ${key}`);
      }
      assertFormContext(fields, map);
    }
    // A later event handler may mutate an earlier field. Success requires a
    // final all-field and exact-node verification.
    verifyValues(document, fields, values, map);
    return { ok: true };
  } catch (reason) {
    const error = reason instanceof Error ? reason.message : String(reason);
    let rollbackFailed = false;
    for (const { field } of fields) {
      const original = originals.get(field);
      if (original === undefined) continue;
      try {
        setNativeValue(field, original);
      } catch {
        rollbackFailed = true;
      }
    }
    // Verify after every restore. Replaced/disconnected nodes are treated as
    // an unprovable rollback even when the replacement currently looks blank.
    for (const { selector, field } of fields) {
      const original = originals.get(field);
      if (original === undefined) continue;
      try {
        if (
          field.value !== original
          || !field.isConnected
          || resolveField(document, selector) !== field
        ) rollbackFailed = true;
      } catch {
        rollbackFailed = true;
      }
    }
    return {
      ok: false,
      code: rollbackFailed ? 'rollback_failed' : 'fill_failed',
      error,
    };
  }
}

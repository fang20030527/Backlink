import { stableId } from '../core/ids';
import type {
  CandidatePageIdentity,
  FillFormMap,
} from './contracts';

function normalizedText(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

export function normalizedDocumentUrl(value: string): string {
  const url = new URL(value);
  url.hash = '';
  return url.href;
}

export async function articleFingerprint(input: {
  title: string;
  text: string;
  language: string;
}): Promise<string> {
  return stableId([
    normalizedText(input.title),
    normalizedText(input.text),
    input.language.trim().toLowerCase(),
  ]);
}

export async function formFingerprint(
  form: FillFormMap,
  formInstanceToken = '',
): Promise<string> {
  return stableId([
    formInstanceToken,
    form.adapter,
    String(form.confidence),
    form.actionUrl ?? '',
    form.method ?? '',
    form.selectors.author,
    form.selectors.email,
    form.selectors.website ?? '',
    form.selectors.comment,
  ]);
}

export function assertSameArticleIdentity(
  expected: CandidatePageIdentity,
  actual: CandidatePageIdentity,
): void {
  const same = (
    normalizedDocumentUrl(expected.finalUrl)
      === normalizedDocumentUrl(actual.finalUrl)
    && expected.origin === actual.origin
    && expected.pageInstanceToken === actual.pageInstanceToken
    && expected.articleFingerprint === actual.articleFingerprint
  );
  if (!same) throw new Error('target_document_changed');
}

export function assertSamePageIdentity(
  expected: CandidatePageIdentity,
  actual: CandidatePageIdentity,
): void {
  assertSameArticleIdentity(expected, actual);
  if (expected.formFingerprint !== actual.formFingerprint) {
    throw new Error('target_document_changed');
  }
}

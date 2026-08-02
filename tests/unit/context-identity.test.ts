import { describe, expect, it } from 'vitest';
import {
  assertSamePageIdentity,
  normalizedDocumentUrl,
} from '../../src/candidate/context-identity';

const expected = {
  finalUrl: 'https://blog.example/post?view=full#comments',
  origin: 'https://blog.example',
  pageInstanceToken: 'document-token',
  articleFingerprint: 'article-fingerprint',
  formFingerprint: 'form-fingerprint',
};

describe('candidate page identity', () => {
  it('ignores only the URL fragment', () => {
    expect(() => assertSamePageIdentity(expected, {
      ...expected,
      finalUrl: 'https://blog.example/post?view=full#reply',
    })).not.toThrow();
    expect(normalizedDocumentUrl(expected.finalUrl)).toBe(
      'https://blog.example/post?view=full',
    );
  });

  it.each([
    ['query', { finalUrl: 'https://blog.example/post?preview=1' }],
    ['origin', { origin: 'https://other.example' }],
    ['token', { pageInstanceToken: 'new-document-token' }],
    ['article', { articleFingerprint: 'changed-article' }],
    ['form', { formFingerprint: 'changed-form' }],
  ])('rejects changed %s identity', (_label, patch) => {
    expect(() => assertSamePageIdentity(expected, {
      ...expected,
      ...patch,
    })).toThrow('target_document_changed');
  });
});

import { describe, expect, it } from 'vitest';
import type { StorageAreaLike } from '../../src/platform/storage-area';
import {
  AuditStore,
  parseAuditRecord,
  type AuditRecordV2,
} from '../../src/workflow/audits';

class MemoryStorageArea implements StorageAreaLike {
  constructor(readonly values: Record<string, unknown>) {}

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.values[key] };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    Object.assign(this.values, items);
  }
}

const v2: AuditRecordV2 = {
  schemaVersion: 2,
  id: 'queue-1',
  projectId: 'project-1',
  storeRef: { mode: 'local' },
  profileRevision: 2,
  profileDigest: 'profile-digest',
  requestedUrl: 'https://blog.example/article/',
  finalUrl: 'https://blog.example/article/?view=full',
  origin: 'https://blog.example',
  tabId: 42,
  pageInstanceToken: 'document-token',
  articleTitle: 'Article title',
  language: 'en',
  languageConfidence: 1,
  excerpt: 'A bounded excerpt.',
  articleFingerprint: 'article-fingerprint',
  form: {
    adapter: 'wordpress',
    confidence: 1,
    actionUrl: 'https://blog.example/wp-comments-post.php',
    method: 'post',
    selectors: {
      author: '#author',
      email: '#email',
      website: '#url',
      comment: '#comment',
    },
  },
  formFingerprint: 'form-fingerprint',
  linkPlacement: 'website_field',
  commentBody: 'A specific and relevant comment without any link.',
  qualityCodes: ['page_language', 'link_free', 'page_specific'],
  createdAt: '2026-08-02T00:00:00.000Z',
  updatedAt: '2026-08-02T00:00:00.000Z',
};

describe('Audit V1/V2 storage', () => {
  it('keeps a legacy audit visible but never manufactures security context', async () => {
    const area = new MemoryStorageArea({
      auditRecords: [{
        id: 'queue-legacy',
        projectId: 'project-1',
        url: 'https://blog.example/article/',
        language: 'en',
        title: 'Legacy article',
        comment: 'A relevant legacy comment.',
        checks: ['语言一致'],
        form: {
          adapter: 'wordpress',
          selectors: {
            author: '#author',
            email: '#email',
            website: '#url',
            comment: '#comment',
            submit: '#submit',
          },
        },
        createdAt: '2026-07-30T00:00:00.000Z',
      }],
    });

    const record = (await new AuditStore(area).list())[0];

    expect(record).toMatchObject({
      schemaVersion: 1,
      id: 'queue-legacy',
      requiresRegeneration: true,
    });
    expect(record).not.toHaveProperty('storeRef');
    expect(record).not.toHaveProperty('pageInstanceToken');
    expect(record).not.toHaveProperty('form');
  });

  it('round-trips a bound V2 audit and isolates damaged records', async () => {
    const area = new MemoryStorageArea({
      auditRecords: [{ id: 'damaged' }, v2],
    });
    const store = new AuditStore(area);

    expect(await store.list()).toEqual([v2]);
    await store.save({ ...v2, commentBody: 'An edited, still relevant and link-free comment body.' });
    await expect(store.get(v2.id)).resolves.toMatchObject({
      commentBody: 'An edited, still relevant and link-free comment body.',
      storeRef: { mode: 'local' },
      pageInstanceToken: 'document-token',
    });
  });

  it('round-trips a deterministic manual verification receipt', async () => {
    const area = new MemoryStorageArea({ auditRecords: [] });
    const store = new AuditStore(area);
    const verified: AuditRecordV2 = {
      ...v2,
      fillReceipt: {
        filledAt: '2026-08-02T00:01:00.000Z',
        tabId: v2.tabId,
        pageInstanceToken: v2.pageInstanceToken,
        finalUrl: v2.finalUrl,
        formFingerprint: v2.formFingerprint,
        finalCommentDigest: 'comment-digest',
        allFieldsWritten: true,
      },
      submissionBaseline: {
        url: v2.finalUrl,
        successKind: 'none',
        successFingerprint: 'success-before',
        errorFingerprint: 'error-before',
        commentCount: 1,
      },
      verificationReceipt: {
        verifiedAt: '2026-08-02T00:02:00.000Z',
        logId: 'manual-log-id',
        result: 'unknown',
        resultUrl: v2.finalUrl,
      },
    };

    await store.save(verified);

    await expect(store.get(v2.id)).resolves.toEqual(verified);
  });

  it('rejects inconsistent origin and unsafe body-link placement', () => {
    expect(parseAuditRecord({ ...v2, origin: 'https://other.example' })).toBeNull();
    expect(parseAuditRecord({
      ...v2,
      form: { ...v2.form, actionUrl: 'https://other.example/comment' },
    })).toBeNull();
    expect(parseAuditRecord({
      ...v2,
      linkPlacement: 'body_link_fallback',
    })).toBeNull();
    expect(parseAuditRecord({
      ...v2,
      linkPlacement: 'body_link_fallback',
      form: {
        ...v2.form,
        adapter: 'generic',
        selectors: { ...v2.form.selectors, website: null },
      },
    })).toBeNull();
  });
});

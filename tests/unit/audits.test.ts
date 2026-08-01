import { describe, expect, it } from 'vitest';
import type { StorageAreaLike } from '../../src/platform/settings';
import { AuditStore } from '../../src/workflow/audits';

class MemoryStorageArea implements StorageAreaLike {
  constructor(readonly values: Record<string, unknown>) {}

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.values[key] };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    Object.assign(this.values, items);
  }
}

describe('audit storage migration', () => {
  it('keeps legacy manual audits readable when form identity fields are absent', async () => {
    const area = new MemoryStorageArea({
      auditRecords: [{
        id: 'queue-legacy',
        projectId: 'project-1',
        url: 'https://blog.example/article/',
        domain: 'blog.example',
        language: 'en',
        adapter: 'wordpress',
        title: 'Legacy article',
        comment: 'A relevant legacy comment.',
        checks: ['语言一致'],
        form: {
          adapter: 'wordpress',
          confidence: 1,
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

    const records = await new AuditStore(area).list();

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ id: 'queue-legacy' });
    expect(records[0]?.form.actionUrl).toBeUndefined();
    expect(records[0]?.form.method).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import type { StorageAreaLike } from '../../src/platform/storage-area';
import { PublishingSessionStore } from '../../src/platform/publishing-session-store';
import {
  emptyPublishingWorkspace,
  type PublishingSession,
} from '../../src/publishing/workbench';

class MemoryArea implements StorageAreaLike {
  value: unknown;

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.value };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    this.value = Object.values(items)[0];
  }
}

function storedSession(index: number): PublishingSession {
  return {
    schemaVersion: 1,
    id: `session-${index}`,
    sourceMode: 'current_tab',
    queueId: '',
    storeRef: null,
    projectId: 'project-1',
    profileRevision: 1,
    tabId: index + 1,
    requestedUrl: `https://blog.example/post-${index}/`,
    analysis: {
      publishable: true,
      skipReason: '',
      title: `Post ${index}`,
      text: 'Article text.',
      language: 'en',
      languageConfidence: 1,
      existingComments: [],
      discoveredDomains: [],
      latestCommentAt: '',
      warnings: ['no_comments'],
      formCount: 1,
      linkPlacement: 'website_field',
      form: {
        adapter: 'wordpress',
        confidence: 1,
        actionUrl: `https://blog.example/post-${index}/comment`,
        method: 'post',
        selectors: {
          author: '#author',
          email: '#email',
          website: '#url',
          comment: '#comment',
        },
      },
      tabId: index + 1,
      requestedUrl: `https://blog.example/post-${index}/`,
      pageIdentity: {
        finalUrl: `https://blog.example/post-${index}/`,
        origin: 'https://blog.example',
        pageInstanceToken: `document-${index}`,
        articleFingerprint: `article-${index}`,
        formFingerprint: `form-${index}`,
      },
    },
    editedArticleText: 'Article text.',
    generated: null,
    reviewedComment: '',
    embedBodyLink: false,
    status: 'extracted',
    errorCode: '',
    updatedAt: new Date(2026, 7, 2, 0, index).toISOString(),
  };
}

describe('publishing session store', () => {
  it('returns an empty workspace for corrupt persisted state', async () => {
    const area = new MemoryArea();
    area.value = { schemaVersion: 1, sessions: 'unsafe' };

    await expect(new PublishingSessionStore(area).get())
      .resolves.toEqual(emptyPublishingWorkspace());
  });

  it('bounds persisted sessions to the 50 most recently updated rows', async () => {
    const area = new MemoryArea();
    const store = new PublishingSessionStore(area);
    const sessions = Array.from({ length: 55 }, (_, index) => storedSession(index));

    await store.save({
      schemaVersion: 1,
      activeSessionId: 'session-54',
      sessions,
    });
    const loaded = await store.get();

    expect(loaded.sessions).toHaveLength(50);
    expect(loaded.sessions[0]?.id).toBe('session-54');
    expect(loaded.sessions.at(-1)?.id).toBe('session-5');
    expect(loaded.activeSessionId).toBe('session-54');
  });
});

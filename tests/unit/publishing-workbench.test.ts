import { describe, expect, it } from 'vitest';
import type { AnalyzedCandidate } from '../../src/candidate/contracts';
import {
  canFillPublishingSession,
  selectPublishingProject,
  setPublishingEmbedBodyLink,
  setPublishingGeneratedComment,
  setPublishingReviewedComment,
  updatePublishingArticleText,
  type PublishingSession,
} from '../../src/publishing/workbench';

const analysis: AnalyzedCandidate = {
  publishable: true,
  skipReason: '',
  title: 'Local advertising strategy',
  text: 'An article about local advertising budgets.',
  language: 'en',
  languageConfidence: 1,
  existingComments: [],
  discoveredDomains: [],
  latestCommentAt: '',
  warnings: ['captcha', 'no_comments'],
  formCount: 1,
  linkPlacement: 'website_field',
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
  tabId: 42,
  requestedUrl: 'https://blog.example/post/',
  pageIdentity: {
    finalUrl: 'https://blog.example/post/',
    origin: 'https://blog.example',
    pageInstanceToken: 'document-token',
    articleFingerprint: 'article-fingerprint',
    formFingerprint: 'form-fingerprint',
  },
};

function session(): PublishingSession {
  return {
    schemaVersion: 1,
    id: 'session-1',
    sourceMode: 'queue',
    queueId: 'queue-1',
    storeRef: { mode: 'local' },
    projectId: 'project-1',
    profileRevision: 1,
    tabId: 42,
    requestedUrl: analysis.requestedUrl,
    analysis,
    editedArticleText: analysis.text,
    generated: {
      comment: 'A specific original-language comment about local advertising.',
      translationZh: '一条关于本地广告的具体中文译文。',
      language: 'en',
    },
    reviewedComment: 'A specific original-language comment about local advertising.',
    embedBodyLink: false,
    status: 'review',
    errorCode: '',
    updatedAt: '2026-08-02T00:00:00.000Z',
  };
}

describe('publishing workbench session', () => {
  it('invalidates generated review when the article text changes', () => {
    const updated = updatePublishingArticleText(
      session(),
      'Reviewer-edited article context.',
      '2026-08-02T00:01:00.000Z',
    );

    expect(updated).toMatchObject({
      editedArticleText: 'Reviewer-edited article context.',
      generated: null,
      reviewedComment: '',
      status: 'extracted',
    });
  });

  it('invalidates generated review when the selected project changes', () => {
    const updated = selectPublishingProject(
      session(),
      'project-2',
      4,
      '2026-08-02T00:01:00.000Z',
    );

    expect(updated).toMatchObject({
      projectId: 'project-2',
      profileRevision: 4,
      generated: null,
      status: 'extracted',
    });
  });

  it('invalidates generated review when the explicit body-link choice changes', () => {
    const updated = setPublishingEmbedBodyLink(
      session(),
      true,
      '2026-08-02T00:01:00.000Z',
    );

    expect(updated).toMatchObject({
      embedBodyLink: true,
      generated: null,
      status: 'extracted',
    });
  });

  it('stores bilingual generation but never accepts its Chinese translation as the English review', () => {
    const generated = setPublishingGeneratedComment(
      { ...session(), generated: null, reviewedComment: '', status: 'extracted' },
      {
        comment: 'A specific English comment about local advertising.',
        translationZh: '一条关于本地广告的具体中文译文。',
        language: 'en',
      },
      '2026-08-02T00:01:00.000Z',
    );

    expect(generated.reviewedComment).toBe(
      'A specific English comment about local advertising.',
    );
    expect(() => setPublishingReviewedComment(
      generated,
      generated.generated!.translationZh,
      '2026-08-02T00:02:00.000Z',
    )).toThrow('translation_is_review_only');
    expect(canFillPublishingSession(generated)).toBe(true);
  });

  it('keeps a generated no-form session unavailable for autofill', () => {
    const noForm = {
      ...session(),
      analysis: {
        ...analysis,
        publishable: false,
        skipReason: 'no_comment_form' as const,
        formCount: 0,
        linkPlacement: '' as const,
        form: null,
        pageIdentity: {
          ...analysis.pageIdentity,
          formFingerprint: '',
        },
      },
    };

    expect(noForm.generated).not.toBeNull();
    expect(canFillPublishingSession(noForm)).toBe(false);
  });
});

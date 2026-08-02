import { describe, expect, it } from 'vitest';
import type { FillFormMap } from '../../src/candidate/contracts';
import type { ProjectProfile } from '../../src/projects/profile';
import { renderFillValues } from '../../src/workflow/final-comment';

const profile: ProjectProfile = {
  id: 'project-1',
  schemaVersion: 2,
  profileRevision: 1,
  title: 'Arcade Atlas',
  url: 'https://games.example/',
  description: 'Browser strategy games',
  anchorText: 'arcade strategy guide',
  email: 'editor@example.com',
  needsAnchor: false,
  legacyAllowBodyLinkFallback: true,
  legacySpamDomainTokens: [],
};

function form(website: string | null, adapter: FillFormMap['adapter'] = 'wordpress'): FillFormMap {
  return {
    adapter,
    confidence: 1,
    actionUrl: 'https://blog.example/comment',
    method: 'post',
    selectors: { author: '#author', email: '#email', website, comment: '#comment' },
  };
}

const commentBody = 'A specific response to the article that preserves future options.';

describe('fill-time final comment rendering', () => {
  it('keeps the reviewed body link-free when a website field exists', () => {
    expect(renderFillValues({
      commentBody,
      profile,
      form: form('#url'),
      linkPlacement: 'website_field',
    })).toEqual({
      author: profile.title,
      email: profile.email,
      website: profile.url,
      comment: commentBody,
    });
  });

  it('adds exactly one independent anchor for WordPress fallback', () => {
    const values = renderFillValues({
      commentBody,
      profile,
      form: form(null),
      linkPlacement: 'body_link_fallback',
    });

    expect(values.website).toBe('');
    expect(values.comment.match(/<a\b/gu)).toHaveLength(1);
    expect(values.comment).toContain(
      `<a href="${profile.url}">${profile.anchorText}</a>`,
    );
  });

  it('rejects Generic body fallback and linked reviewed drafts', () => {
    expect(() => renderFillValues({
      commentBody,
      profile,
      form: form(null, 'generic'),
      linkPlacement: 'body_link_fallback',
    })).toThrow('body_link_fallback_unsupported');
    expect(() => renderFillValues({
      commentBody: `${commentBody} https://games.example/`,
      profile,
      form: form('#url'),
      linkPlacement: 'website_field',
    })).toThrow('comment_invalid');
    expect(() => renderFillValues({
      commentBody: `${commentBody} [reference][guide]`,
      profile,
      form: form('#url'),
      linkPlacement: 'website_field',
    })).toThrow('comment_invalid');
  });
});

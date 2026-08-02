import { describe, expect, it } from 'vitest';
import { validateComment, validateReviewedComment } from '../../src/ai/quality';

const candidate = {
  language: 'en',
  existingComments: ['Planning one turn ahead keeps more useful options open.'],
};

const good = 'The distinction between immediate value and preserving future options makes the planning advice much more practical.';

describe('reviewed comment quality', () => {
  it('accepts a specific link-free comment', () => {
    expect(validateReviewedComment(good, candidate)).toEqual({ ok: true, codes: [] });
  });

  it.each([
    ['Useful point. https://games.example/', 'contains_url'],
    ['Useful point with <a href="/">a link</a> included.', 'contains_html'],
    ['Useful point with [a link](https://games.example/) included.', 'contains_url'],
    ['Useful point with [a reference][guide] included in the discussion.', 'contains_markdown_link'],
    ['Useful point with //games.example/reference included in the discussion.', 'contains_url'],
    ['Useful point with games.technology/reference included in the discussion.', 'contains_url'],
    ['Contact editor@example.com for a useful discussion.', 'contains_email'],
    ['Great post!', 'too_short'],
    ['I have used this exact method as a customer and it always works.', 'fabricated_experience'],
  ])('rejects unsafe draft %s', (comment, code) => {
    const result = validateReviewedComment(comment, candidate);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe(code);
  });

  it('does not guess a script when language is undetermined', () => {
    expect(validateComment(good, {
      minLength: 20,
      maxLength: 1_000,
      language: 'und',
      bannedPhrases: [],
      existingComments: [],
      previousComments: [],
    }).ok).toBe(true);
  });
});

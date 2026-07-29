import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeCandidate } from '../../src/candidate/analyze';
import { fillCommentForm } from '../../src/candidate/page-operations';

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('candidate filtering', () => {
  it.each([
    [
      'login form',
      '<form id="loginform"><input type="password"></form>',
      'login_required',
    ],
    [
      'captcha',
      '<iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe>',
      'captcha',
    ],
    [
      'consent gate',
      '<div id="cookie-consent" role="dialog">Accept cookies</div>',
      'consent_required',
    ],
    [
      'closed comments',
      '<p class="comments-closed">Comments are closed.</p>',
      'comments_closed',
    ],
    [
      'missing comment form',
      '<article><p>Article only</p></article>',
      'no_comment_form',
    ],
    [
      'missing website field',
      '<form><input name="author"><input name="email"><textarea name="comment"></textarea><button type="submit">Post</button></form>',
      'no_website_field',
    ],
  ])('marks %s as a normal skip', (_name, html, skipReason) => {
    expect(analyzeCandidate(parse(html))).toMatchObject({
      publishable: false,
      skipReason,
    });
  });
});

describe('WordPress candidate analysis', () => {
  it('extracts bounded context, discovered domains, and a confident form map', () => {
    const html = readFileSync(
      resolve(process.cwd(), 'tests/fixtures/wordpress-comment.html'),
      'utf8',
    );

    expect(analyzeCandidate(parse(html))).toEqual({
      publishable: true,
      skipReason: '',
      title: 'Planning Better Puzzle Moves',
      text: 'Planning Better Puzzle Moves Looking two moves ahead helps players avoid blocking important tiles.',
      language: 'en',
      existingComments: ['I also check the corners before each move.'],
      discoveredDomains: ['player.example'],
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
    });
  });

  it('fills mapped fields and dispatches input events without submitting', () => {
    const html = readFileSync(
      resolve(process.cwd(), 'tests/fixtures/wordpress-comment.html'),
      'utf8',
    );
    const document = parse(html);
    const analysis = analyzeCandidate(document);
    const form = document.querySelector('form')!;
    let submitted = false;
    form.addEventListener('submit', () => { submitted = true; });

    fillCommentForm(document, analysis.form!, {
      author: 'Alex',
      email: 'alex@example.com',
      website: 'https://games.example/',
      comment: 'A relevant comment.',
    });

    expect((document.querySelector('#author') as HTMLInputElement).value).toBe('Alex');
    expect((document.querySelector('#comment') as HTMLTextAreaElement).value)
      .toBe('A relevant comment.');
    expect(submitted).toBe(false);
  });
});

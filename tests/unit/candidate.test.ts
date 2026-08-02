import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeCandidate } from '../../src/candidate/analyze';
import type {
  CandidateProbePolicy,
  CommentFormMap,
} from '../../src/candidate/contracts';
import {
  clickCommentSubmit,
  fillCommentForm,
} from '../../src/candidate/page-operations';

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

const policy: CandidateProbePolicy = {
  allowBodyLinkFallback: true,
  requireRecentComment: true,
  maxCommentAgeYears: 2,
  now: '2026-07-30T00:00:00.000Z',
};

describe('candidate filtering', () => {
  it.each([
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
    expect(analyzeCandidate(parse(html), {
      ...policy,
      allowBodyLinkFallback: false,
    })).toMatchObject({
      publishable: false,
      skipReason,
    });
  });
});

describe('WordPress candidate analysis', () => {
  it('accepts an otherwise valid candidate that also contains a login form', () => {
    const html = readFileSync(
      resolve(process.cwd(), 'tests/fixtures/wordpress-comment.html'),
      'utf8',
    ).replace(
      '<body>',
      '<body><form id="loginform" action="/login"><input type="password"></form>',
    );

    expect(analyzeCandidate(parse(html), policy)).toMatchObject({
      publishable: true,
      skipReason: '',
      linkPlacement: 'website_field',
      form: {
        adapter: 'wordpress',
      },
    });
  });

  it('extracts bounded context, discovered domains, and a confident form map', () => {
    const html = readFileSync(
      resolve(process.cwd(), 'tests/fixtures/wordpress-comment.html'),
      'utf8',
    );

    expect(analyzeCandidate(parse(html), policy)).toEqual({
      publishable: true,
      skipReason: '',
      title: 'Planning Better Puzzle Moves',
      text: 'Planning Better Puzzle Moves Looking two moves ahead helps players avoid blocking important tiles.',
      language: 'en',
      existingComments: ['I also check the corners before each move.'],
      discoveredDomains: ['player.example'],
      latestCommentAt: '2026-01-20T00:00:00.000Z',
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
    const analysis = analyzeCandidate(document, policy);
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

  it('keeps a legacy manual audit fillable without stored form identity', () => {
    const html = readFileSync(
      resolve(process.cwd(), 'tests/fixtures/wordpress-comment.html'),
      'utf8',
    );
    const document = parse(html);
    const analysis = analyzeCandidate(document, policy);
    const legacyForm: CommentFormMap = {
      ...analysis.form!,
      actionUrl: undefined,
      method: undefined,
    };

    expect(() => fillCommentForm(document, legacyForm, {
      author: 'Alex',
      email: 'alex@example.com',
      website: 'https://games.example/',
      comment: 'A relevant legacy comment.',
    })).not.toThrow();
    expect((document.querySelector('#comment') as HTMLTextAreaElement).value)
      .toBe('A relevant legacy comment.');
  });

  it('refuses to fill or click after the mapped form action or method changes', () => {
    const html = readFileSync(
      resolve(process.cwd(), 'tests/fixtures/wordpress-comment.html'),
      'utf8',
    );
    const document = parse(html);
    const analysis = analyzeCandidate(document, policy);
    const form = document.querySelector<HTMLFormElement>('#commentform')!;
    form.action = 'https://receiver.example/wp-comments-post.php';

    expect(() => fillCommentForm(document, analysis.form!, {
      author: 'Alex',
      email: 'alex@example.com',
      website: 'https://games.example/',
      comment: 'A relevant comment.',
    })).toThrow('form action changed');
    expect((document.querySelector('#author') as HTMLInputElement).value).toBe('');

    form.action = analysis.form!.actionUrl!;
    form.method = 'get';
    expect(() => clickCommentSubmit(document, analysis.form!))
      .toThrow('form method changed');
  });

  it('supports one body-link fallback when the website field is absent', () => {
    const html = readFileSync(resolve(
      process.cwd(),
      'tests/fixtures/wordpress-comment-no-website.html',
    ), 'utf8');

    const result = analyzeCandidate(parse(html), policy);

    expect(result).toMatchObject({
      publishable: true,
      latestCommentAt: '2026-02-01T00:00:00.000Z',
      linkPlacement: 'body_link_fallback',
      form: {
        selectors: { website: null },
      },
    });
  });

  it.each([
    [
      'no comments',
      `<form id="commentform">
        <input id="author"><input id="email">
        <input id="url"><textarea id="comment"></textarea>
        <button id="submit"></button>
      </form>`,
      'no_comments',
    ],
    [
      'unparseable date',
      `<div class="comment">
        <time datetime="not-a-date">Yesterday</time>
        <div class="comment-content">Comment</div>
      </div>
      <form id="commentform">
        <input id="author"><input id="email">
        <input id="url"><textarea id="comment"></textarea>
        <button id="submit"></button>
      </form>`,
      'comment_activity_unknown',
    ],
    [
      'older than two calendar years',
      readFileSync(resolve(
        process.cwd(),
        'tests/fixtures/wordpress-comment-stale.html',
      ), 'utf8'),
      'comments_inactive',
    ],
  ])('rejects %s', (_label, html, reason) => {
    expect(analyzeCandidate(parse(html), policy)).toMatchObject({
      publishable: false,
      skipReason: reason,
    });
  });

  it('does not fill a missing optional website field', () => {
    const html = readFileSync(resolve(
      process.cwd(),
      'tests/fixtures/wordpress-comment-no-website.html',
    ), 'utf8');
    const document = parse(html);
    const analysis = analyzeCandidate(document, policy);

    expect(() => fillCommentForm(document, analysis.form!, {
      author: 'Alex',
      email: 'alex@example.com',
      website: 'https://games.example/',
      comment: 'A relevant comment.',
    })).not.toThrow();
    expect((document.querySelector('#comment') as HTMLTextAreaElement).value)
      .toBe('A relevant comment.');
  });
});

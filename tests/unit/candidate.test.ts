import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// @ts-expect-error jsdom is an existing test dependency without bundled types.
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import {
  analyzeCandidate,
  publishingCandidateProbePolicy,
} from '../../src/candidate/analyze';
import type { CandidateProbePolicy } from '../../src/candidate/contracts';
import { fillCommentForm } from '../../src/candidate/page-operations';

function parse(html: string): Document {
  return new JSDOM(html, {
    url: 'https://blog.example/article/',
  }).window.document;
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
      'no comment form',
      '<article><h1>Readable article</h1><p>Useful context without a form.</p></article>',
      'no_comment_form',
    ],
    [
      'closed comments',
      '<article><h1>Closed article</h1><p>Useful context remains readable.</p></article><p class="comments-closed">Comments are closed.</p>',
      'comments_closed',
    ],
    [
      'login wall',
      '<article><h1>Login article</h1><p>Useful context remains readable.</p></article><p class="must-log-in">You must log in to post a comment.</p>',
      'login_required',
    ],
    [
      'unsupported fields',
      '<article><h1>Unsupported form article</h1><p>Useful context remains readable.</p></article><form><textarea name="comment"></textarea></form>',
      'unsupported_form',
    ],
    [
      'cross-origin iframe form',
      '<article><h1>Iframe article</h1><p>Useful context remains readable.</p></article><iframe src="https://comments.example/embed"></iframe>',
      'cross_origin_iframe',
    ],
  ])('keeps page content available for publishing with %s', async (
    _label,
    html,
    skipReason,
  ) => {
    const result = await analyzeCandidate(
      parse(html),
      publishingCandidateProbePolicy(policy.now),
      'publishing-token',
    );

    expect(result).toMatchObject({
      publishable: false,
      skipReason,
      language: 'und',
      pageIdentity: {
        finalUrl: 'https://blog.example/article/',
        origin: 'https://blog.example',
        pageInstanceToken: 'publishing-token',
      },
    });
    expect(result.title).not.toBe('');
    expect(result.text).toContain('Useful context');
    expect(result.pageIdentity.articleFingerprint).toHaveLength(64);
    expect(result.pageIdentity.formFingerprint).toBe('');
  });

  it('keeps Turnstile and zero comments as publishing warnings without weakening collection', async () => {
    const html = `
      <html lang="en"><body>
        <article>
          <h1>Local advertising strategy</h1>
          <p>The article examines how audio companies compete for local advertising budgets.</p>
        </article>
        <form id="commentform" action="/wp-comments-post.php" method="post">
          <textarea id="comment" name="comment"></textarea>
          <input id="author" name="author">
          <input id="email" name="email">
          <input id="url" name="url">
          <span class="cf-turnstile cf-turnstile-comments"></span>
        </form>
      </body></html>`;

    await expect(analyzeCandidate(parse(html), policy, 'strict-token'))
      .resolves.toMatchObject({
        publishable: false,
        skipReason: 'captcha',
      });

    await expect(analyzeCandidate(
      parse(html),
      publishingCandidateProbePolicy(policy.now),
      'publishing-token',
    )).resolves.toMatchObject({
      publishable: true,
      skipReason: '',
      warnings: ['captcha', 'no_comments'],
      formCount: 1,
      form: { adapter: 'wordpress' },
    });
  });

  it('keeps closed comments blocking under the publishing policy', async () => {
    await expect(analyzeCandidate(parse(`
      <article><h1>Closed discussion</h1></article>
      <p class="comments-closed">Comments are closed.</p>
    `), publishingCandidateProbePolicy(policy.now), 'document-token'))
      .resolves.toMatchObject({
        publishable: false,
        skipReason: 'comments_closed',
      });
  });

  it('keeps multiple public comment forms ambiguous and blocking', async () => {
    const html = `
      <article>
        <h1>Two independent discussions</h1>
        <p>The article contains enough context for a specific response.</p>
      </article>
      <div class="comment">
        <time datetime="2026-07-01T00:00:00.000Z"></time>
        <div class="comment-content">A recent public comment.</div>
      </div>
      <form id="commentform" action="/wp-comments-post.php">
        <input id="author"><input id="email"><input id="url">
        <textarea id="comment"></textarea>
      </form>
      <form id="independent-comment-form" action="/comments">
        <input name="name"><input type="email" name="email">
        <input type="url" name="website">
        <textarea name="comment"></textarea>
      </form>
    `;

    await expect(analyzeCandidate(
      parse(html),
      publishingCandidateProbePolicy(policy.now),
      'document-token',
    )).resolves.toMatchObject({
      publishable: false,
      skipReason: 'unsupported_form',
      formCount: 2,
    });

    await expect(analyzeCandidate(
      parse(html),
      policy,
      'strict-token',
    )).resolves.toMatchObject({
      publishable: true,
      skipReason: '',
      formCount: 2,
    });
  });

  it.each([
    ['captcha', '<iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe>', 'captcha'],
    ['consent gate', '<div id="cookie-consent" role="dialog">Accept cookies</div>', 'consent_required'],
    ['closed comments', '<p class="comments-closed">Comments are closed.</p>', 'comments_closed'],
    ['missing comment form', '<article><p>Article only</p></article>', 'no_comment_form'],
    [
      'missing website field',
      '<form><input name="author"><input name="email"><textarea name="comment"></textarea><button type="submit">Post</button></form>',
      'no_website_field',
    ],
  ])('marks %s as a normal skip', async (_name, html, skipReason) => {
    await expect(analyzeCandidate(parse(html), {
      ...policy,
      allowBodyLinkFallback: false,
    }, 'document-token')).resolves.toMatchObject({
      publishable: false,
      skipReason,
    });
  });
});

describe('WordPress candidate analysis', () => {
  it('accepts a public comment form even when an unrelated login form exists', async () => {
    const html = readFileSync(
      resolve(process.cwd(), 'tests/fixtures/wordpress-comment.html'),
      'utf8',
    ).replace(
      '<body>',
      '<body><form id="loginform" action="/login"><input type="password"></form>',
    );

    await expect(analyzeCandidate(parse(html), policy, 'document-token'))
      .resolves.toMatchObject({
        publishable: true,
        skipReason: '',
        linkPlacement: 'website_field',
        form: { adapter: 'wordpress' },
      });
  });

  it('recognizes a true comment login wall when no public form exists', async () => {
    await expect(analyzeCandidate(parse(`
      <article><h1>Private discussion</h1></article>
      <p class="must-log-in">You must log in to post a comment.</p>
    `), policy, 'document-token')).resolves.toMatchObject({
      publishable: false,
      skipReason: 'login_required',
    });
  });

  it('extracts bounded context, page token, fingerprints and a form map without submit selector', async () => {
    const html = readFileSync(
      resolve(process.cwd(), 'tests/fixtures/wordpress-comment.html'),
      'utf8',
    );

    const result = await analyzeCandidate(parse(html), policy, 'document-token');

    expect(result).toMatchObject({
      publishable: true,
      skipReason: '',
      title: 'Planning Better Puzzle Moves',
      text: 'Planning Better Puzzle Moves Looking two moves ahead helps players avoid blocking important tiles.',
      language: 'en',
      languageConfidence: 1,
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
        },
      },
      pageIdentity: {
        pageInstanceToken: 'document-token',
      },
    });
    expect(result.pageIdentity.articleFingerprint).toHaveLength(64);
    expect(result.pageIdentity.formFingerprint).toHaveLength(64);
    expect(result.form?.selectors).not.toHaveProperty('submit');
  });



  it('rejects a mapped form whose required field is disabled', async () => {
    const html = readFileSync(
      resolve(process.cwd(), 'tests/fixtures/wordpress-comment.html'),
      'utf8',
    ).replace('<input id="email"', '<input disabled id="email"');

    await expect(analyzeCandidate(parse(html), policy, 'document-token'))
      .resolves.toMatchObject({
        publishable: false,
        skipReason: 'unsupported_form',
      });
  });

  it('uses article content without persisting form or comment-list text', async () => {
    const document = parse(`
      <html lang="en"><head><title>Fallback content</title></head><body>
        <h1>Fallback heading</h1>
        <p>A precise body paragraph about tile planning.</p>
        <div class="comment"><div class="comment-content">Third-party comment text.</div></div>
        <form id="commentform">
          <input id="author"><input id="email"><input id="url">
          <textarea id="comment">Draft field text.</textarea>
        </form>
      </body></html>`);

    const result = await analyzeCandidate(document, {
      ...policy,
      requireRecentComment: false,
    }, 'document-token');

    expect(result.text).toContain('A precise body paragraph about tile planning.');
    expect(result.text).not.toContain('Third-party comment text.');
    expect(result.text).not.toContain('Draft field text.');
  });

  it('uses a cleaned body fallback without navigation, footer, comments, or form text', async () => {
    const result = await analyzeCandidate(parse(`
      <html><head><title>Body fallback title</title></head><body>
        <header>Global header text</header>
        <nav>Navigation text</nav>
        <section>
          <h1>Body fallback heading</h1>
          <p>Useful context from a page without article or main.</p>
        </section>
        <div id="comments">Comment list text</div>
        <form><textarea name="comment">Form draft text</textarea></form>
        <footer>Global footer text</footer>
      </body></html>
    `), publishingCandidateProbePolicy(policy.now), 'publishing-token');

    expect(result.title).toBe('Body fallback heading');
    expect(result.text).toContain('Useful context from a page');
    expect(result.text).not.toMatch(
      /Global header|Navigation|Comment list|Form draft|Global footer/,
    );
  });

  it('fills mapped fields and dispatches input events without submitting', async () => {
    const document = parse(readFileSync(
      resolve(process.cwd(), 'tests/fixtures/wordpress-comment.html'),
      'utf8',
    ));
    const analysis = await analyzeCandidate(document, policy, 'document-token');
    let submitted = false;
    document.querySelector('form')?.addEventListener('submit', (event) => {
      event.preventDefault();
      submitted = true;
    });

    expect(fillCommentForm(document, analysis.form!, {
      author: 'Alex',
      email: 'alex@example.com',
      website: 'https://games.example/',
      comment: 'A relevant comment with enough detail for review.',
    })).toEqual({ ok: true });

    expect((document.querySelector('#author') as HTMLInputElement).value).toBe('Alex');
    expect((document.querySelector('#comment') as HTMLTextAreaElement).value)
      .toBe('A relevant comment with enough detail for review.');
    expect(submitted).toBe(false);
  });

  it('fails closed after the mapped form action changes and changes no field', async () => {
    const document = parse(readFileSync(
      resolve(process.cwd(), 'tests/fixtures/wordpress-comment.html'),
      'utf8',
    ));
    const analysis = await analyzeCandidate(document, policy, 'document-token');
    const form = document.querySelector<HTMLFormElement>('#commentform')!;
    form.action = 'https://receiver.example/wp-comments-post.php';

    expect(fillCommentForm(document, analysis.form!, {
      author: 'Alex',
      email: 'alex@example.com',
      website: 'https://games.example/',
      comment: 'A relevant comment with enough detail for review.',
    })).toMatchObject({ ok: false, code: 'fill_failed' });
    expect((document.querySelector('#author') as HTMLInputElement).value).toBe('');
  });

  it('supports WordPress body-link placement only when the website field is absent', async () => {
    const html = readFileSync(resolve(
      process.cwd(),
      'tests/fixtures/wordpress-comment-no-website.html',
    ), 'utf8');

    await expect(analyzeCandidate(parse(html), policy, 'document-token'))
      .resolves.toMatchObject({
        publishable: true,
        latestCommentAt: '2026-02-01T00:00:00.000Z',
        linkPlacement: 'body_link_fallback',
        form: { adapter: 'wordpress', selectors: { website: null } },
      });
  });

  it.each([
    [
      'no comments',
      `<form id="commentform"><input id="author"><input id="email"><input id="url"><textarea id="comment"></textarea></form>`,
      'no_comments',
    ],
    [
      'unparseable date',
      `<div class="comment"><time datetime="not-a-date">Yesterday</time><div class="comment-content">Comment</div></div>
       <form id="commentform"><input id="author"><input id="email"><input id="url"><textarea id="comment"></textarea></form>`,
      'comment_activity_unknown',
    ],
    [
      'older than two calendar years',
      readFileSync(resolve(process.cwd(), 'tests/fixtures/wordpress-comment-stale.html'), 'utf8'),
      'comments_inactive',
    ],
  ])('rejects %s', async (_label, html, reason) => {
    await expect(analyzeCandidate(parse(html), policy, 'document-token'))
      .resolves.toMatchObject({ publishable: false, skipReason: reason });
  });

  it('does not write a website field when the mapped form does not have one', async () => {
    const document = parse(readFileSync(resolve(
      process.cwd(),
      'tests/fixtures/wordpress-comment-no-website.html',
    ), 'utf8'));
    const analysis = await analyzeCandidate(document, policy, 'document-token');

    expect(fillCommentForm(document, analysis.form!, {
      author: 'Alex',
      email: 'alex@example.com',
      website: '',
      comment: 'A relevant comment with enough detail for review.',
    })).toEqual({ ok: true });
    expect((document.querySelector('#comment') as HTMLTextAreaElement).value)
      .toBe('A relevant comment with enough detail for review.');
  });
});

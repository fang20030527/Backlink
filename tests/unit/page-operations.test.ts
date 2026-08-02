import { describe, expect, it, vi } from 'vitest';
import { analyzeCandidate } from '../../src/candidate/analyze';
import type { CandidateProbePolicy } from '../../src/candidate/contracts';
import {
  fillCommentForm,
  fillCommentFormForIdentity,
} from '../../src/candidate/page-operations';

const form = {
  adapter: 'wordpress' as const,
  confidence: 1,
  actionUrl: new URL('/comment', document.location.href).href,
  method: 'post' as const,
  selectors: {
    author: '#author',
    email: '#email',
    website: '#url',
    comment: '#comment',
  },
};

const policy: CandidateProbePolicy = {
  allowBodyLinkFallback: true,
  requireRecentComment: false,
  maxCommentAgeYears: 2,
  now: '2026-08-02T00:00:00.000Z',
};

function renderFixture(): void {
  document.documentElement.lang = 'en';
  document.body.innerHTML = `
    <article><h1>Specific article</h1><p>Stable article content.</p></article>
    <form id="commentform" action="/comment" method="post">
      <input id="author"><input id="email"><input id="url">
      <textarea id="comment"></textarea><button type="submit">Post</button>
    </form>`;
}

const values = {
  author: 'Arcade Atlas',
  email: 'editor@example.com',
  website: 'https://games.example/',
  comment: 'A useful, specific observation about the article content.',
};

describe('candidate page operations', () => {
  it('exports atomic filling behavior and does not trigger submit', () => {
    renderFixture();
    const submit = vi.fn((event: Event) => event.preventDefault());
    document.querySelector('form')?.addEventListener('submit', submit);

    expect(fillCommentForm(document, form, values)).toEqual({ ok: true });
    expect(submit).not.toHaveBeenCalled();
  });

  it('rechecks page identity in the same content operation that writes fields', async () => {
    renderFixture();
    const approved = await analyzeCandidate(document, policy, 'document-token');
    document.querySelector('article p')!.textContent = 'Replacement article content.';

    await expect(fillCommentFormForIdentity(document, {
      expectedIdentity: approved.pageIdentity,
      policy,
      pageInstanceToken: 'document-token',
      values,
    })).rejects.toThrow('target_document_changed');
    expect((document.querySelector('#author') as HTMLInputElement).value).toBe('');
    expect((document.querySelector('#comment') as HTMLTextAreaElement).value).toBe('');
  });
  it('rejects an identical mapped-field replacement before changing any value', async () => {
    renderFixture();
    const approved = await analyzeCandidate(document, policy, 'document-token');
    const email = document.querySelector('#email') as HTMLInputElement;
    email.replaceWith(email.cloneNode(true));

    await expect(fillCommentFormForIdentity(document, {
      expectedIdentity: approved.pageIdentity,
      policy,
      pageInstanceToken: 'document-token',
      values,
    })).rejects.toThrow('target_document_changed');
    expect((document.querySelector('#author') as HTMLInputElement).value).toBe('');
    expect((document.querySelector('#email') as HTMLInputElement).value).toBe('');
    expect((document.querySelector('#comment') as HTMLTextAreaElement).value).toBe('');
  });

});

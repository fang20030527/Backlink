// @ts-expect-error jsdom is an existing test dependency without bundled types.
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { atomicFill } from '../../src/candidate/atomic-fill';
import type { FillFormMap } from '../../src/candidate/contracts';

function fixture() {
  document.body.innerHTML = `
    <form id="commentform" action="/comment" method="post">
      <input id="author" value="original author">
      <input id="email" value="original@example.com">
      <input id="url" value="https://old.example/">
      <textarea id="comment">original comment</textarea>
      <button type="submit">Submit</button>
    </form>`;
  const form: FillFormMap = {
    adapter: 'wordpress',
    confidence: 1,
    actionUrl: new URL('/comment', document.location.href).href,
    method: 'post',
    selectors: {
      author: '#author',
      email: '#email',
      website: '#url',
      comment: '#comment',
    },
  };
  const values = {
    author: 'Arcade Atlas',
    email: 'editor@example.com',
    website: 'https://games.example/',
    comment: 'A specific response to the article that contains no link.',
  };
  return { form, values };
}

describe('atomic form fill', () => {
  it('preflights all fields, writes native values and never submits', () => {
    const submit = vi.fn((event: Event) => event.preventDefault());
    document.querySelector('form')?.addEventListener('submit', submit);
    const { form, values } = fixture();

    expect(atomicFill(document, form, values)).toEqual({ ok: true });
    expect((document.querySelector('#author') as HTMLInputElement).value).toBe(values.author);
    expect((document.querySelector('#email') as HTMLInputElement).value).toBe(values.email);
    expect((document.querySelector('#url') as HTMLInputElement).value).toBe(values.website);
    expect((document.querySelector('#comment') as HTMLTextAreaElement).value).toBe(values.comment);
    expect(submit).not.toHaveBeenCalled();
  });

  it('changes no field when preflight finds a read-only required field', () => {
    const { form, values } = fixture();
    (document.querySelector('#comment') as HTMLTextAreaElement).readOnly = true;

    const result = atomicFill(document, form, values);

    expect(result).toMatchObject({ ok: false, code: 'fill_failed' });
    expect((document.querySelector('#author') as HTMLInputElement).value).toBe('original author');
    expect((document.querySelector('#email') as HTMLInputElement).value).toBe('original@example.com');
  });

  it('rolls every changed field back when a later verification fails', () => {
    const { form, values } = fixture();
    const comment = document.querySelector('#comment') as HTMLTextAreaElement;
    let sabotage = true;
    comment.addEventListener('input', () => {
      if (sabotage && comment.value === values.comment) {
        sabotage = false;
        comment.value = 'blocked by page script';
      }
    });

    const result = atomicFill(document, form, values);

    expect(result).toMatchObject({ ok: false, code: 'fill_failed' });
    expect((document.querySelector('#author') as HTMLInputElement).value).toBe('original author');
    expect((document.querySelector('#email') as HTMLInputElement).value).toBe('original@example.com');
    expect((document.querySelector('#url') as HTMLInputElement).value).toBe('https://old.example/');
    expect(comment.value).toBe('original comment');
  });

  it('reports rollback failure and never claims success', () => {
    const { form, values } = fixture();
    const author = document.querySelector('#author') as HTMLInputElement;
    const comment = document.querySelector('#comment') as HTMLTextAreaElement;
    let blockAuthorRollback = false;
    author.addEventListener('input', () => {
      if (blockAuthorRollback && author.value === 'original author') {
        author.value = 'rollback blocked';
      }
    });
    comment.addEventListener('input', () => {
      if (comment.value === values.comment) {
        blockAuthorRollback = true;
        comment.value = 'verification blocked';
      }
    });

    expect(atomicFill(document, form, values)).toMatchObject({
      ok: false,
      code: 'rollback_failed',
    });
  });

  it('performs a final all-field verification after later events run', () => {
    const { form, values } = fixture();
    const author = document.querySelector('#author') as HTMLInputElement;
    const comment = document.querySelector('#comment') as HTMLTextAreaElement;
    let sabotage = true;
    comment.addEventListener('change', () => {
      if (sabotage && comment.value === values.comment) {
        sabotage = false;
        author.value = 'changed by a later page listener';
      }
    });

    expect(atomicFill(document, form, values)).toMatchObject({
      ok: false,
      code: 'fill_failed',
    });
    expect(author.value).toBe('original author');
    expect(comment.value).toBe('original comment');
  });

  it('uses the target document realm for setters and events', () => {
    const isolatedWindow = new JSDOM(`<!doctype html><body>
      <form id="commentform" action="/comment" method="post">
        <input id="author"><input id="email"><input id="url">
        <textarea id="comment"></textarea>
      </form>
    </body>`, {
      url: document.location.href,
    }).window;
    const isolated = isolatedWindow.document;
    const form: FillFormMap = {
      adapter: 'wordpress',
      confidence: 1,
      actionUrl: new URL('/comment', isolated.location.href).href,
      method: 'post',
      selectors: {
        author: '#author',
        email: '#email',
        website: '#url',
        comment: '#comment',
      },
    };
    const values = {
      author: 'Arcade Atlas',
      email: 'editor@example.com',
      website: 'https://games.example/',
      comment: 'A specific response to the article that contains no link.',
    };

    expect(atomicFill(isolated, form, values)).toEqual({ ok: true });
    expect((isolated.querySelector('#comment') as HTMLTextAreaElement).value)
      .toBe(values.comment);
    isolatedWindow.close();
  });

  it('reports rollback failure when a page listener replaces a mapped field', () => {
    const { form, values } = fixture();
    const comment = document.querySelector('#comment') as HTMLTextAreaElement;
    comment.addEventListener('input', () => {
      if (comment.value !== values.comment) return;
      const replacement = comment.cloneNode() as HTMLTextAreaElement;
      replacement.value = values.comment;
      comment.replaceWith(replacement);
    }, { once: true });

    expect(atomicFill(document, form, values)).toMatchObject({
      ok: false,
      code: 'rollback_failed',
    });
    expect((document.querySelector('#author') as HTMLInputElement).value)
      .toBe('original author');
  });

  it('rejects a cross-Origin form action before changing any field', () => {
    const { form, values } = fixture();
    const liveForm = document.querySelector('form')!;
    liveForm.action = 'https://attacker.example/comment';
    form.actionUrl = liveForm.action;

    expect(atomicFill(document, form, values)).toMatchObject({
      ok: false,
      code: 'fill_failed',
    });
    expect((document.querySelector('#author') as HTMLInputElement).value)
      .toBe('original author');
    expect((document.querySelector('#comment') as HTMLTextAreaElement).value)
      .toBe('original comment');
  });

  it('rejects duplicate field mappings before changing the page', () => {
    const { form, values } = fixture();
    form.selectors.email = '#author';

    expect(atomicFill(document, form, values)).toMatchObject({
      ok: false,
      code: 'fill_failed',
    });
    expect((document.querySelector('#author') as HTMLInputElement).value)
      .toBe('original author');
  });
});

import { describe, expect, it, vi } from 'vitest';
import { AiClient } from '../../src/ai/client';
import { validateComment } from '../../src/ai/quality';

describe('AI providers', () => {
  it('calls Gemini with the configured model and extracts plain text', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      candidates: [{
        content: { parts: [{ text: 'A relevant comment.' }] },
      }],
    }), { status: 200 }));
    const client = new AiClient(fetcher);

    await expect(client.generate({
      provider: 'gemini',
      model: 'gemini-test',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'secret',
      prompt: 'Write one comment.',
    })).resolves.toBe('A relevant comment.');

    expect(fetcher).toHaveBeenCalledWith(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'x-goog-api-key': 'secret' }),
      }),
    );
  });

  it('calls an OpenAI-compatible chat completions endpoint', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: 'Useful observation.' } }],
    }), { status: 200 }));
    const client = new AiClient(fetcher);

    await expect(client.generate({
      provider: 'openai-compatible',
      model: 'model-test',
      baseUrl: 'https://ai.example/v1',
      apiKey: 'secret',
      prompt: 'Write one comment.',
    })).resolves.toBe('Useful observation.');

    expect(fetcher).toHaveBeenCalledWith(
      'https://ai.example/v1/chat/completions',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});

const qualityContext = {
  minLength: 20,
  maxLength: 500,
  language: 'en',
  bannedPhrases: ['buy now'],
  existingComments: ['Planning the corners first keeps the board open.'],
  previousComments: [],
};

describe('comment quality', () => {
  it.each([
    ['', 'empty'],
    ['Great post! Thanks for sharing!', 'generic_praise'],
    ['keyword keyword keyword keyword strategy', 'keyword_stuffing'],
    ['Read more at https://spam.example/path today', 'contains_url'],
    ['You should buy now because this is amazing.', 'banned_phrase'],
  ])('rejects unsafe or low-quality text', (comment, code) => {
    expect(validateComment(comment, qualityContext)).toEqual({ ok: false, code });
  });

  it('accepts a specific, relevant-looking comment', () => {
    expect(validateComment(
      'Looking two moves ahead is a useful way to keep the corner tiles available.',
      qualityContext,
    )).toEqual({ ok: true });
  });
});

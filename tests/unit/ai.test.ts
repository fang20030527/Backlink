import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiClient } from '../../src/ai/client';
import { AiRequestError } from '../../src/ai/errors';
import { validateComment } from '../../src/ai/quality';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AI providers', () => {
  it('calls the default fetch implementation with the global context', async () => {
    vi.stubGlobal('fetch', vi.fn(function (this: unknown) {
      if (this !== globalThis) throw new TypeError('Illegal invocation');
      return Promise.resolve(new Response(JSON.stringify({
        choices: [{ message: { content: 'Default fetch works.' } }],
      }), { status: 200 }));
    }));

    await expect(new AiClient().generate({
      provider: 'evolink-deepseek-v4',
      model: 'deepseek-v4-flash',
      baseUrl: 'https://direct.evolink.ai/v1',
      apiKey: 'test-secret',
      prompt: 'Write one comment.',
    })).resolves.toBe('Default fetch works.');
  });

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
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          model: 'model-test',
          messages: [{ role: 'user', content: 'Write one comment.' }],
          temperature: 0.7,
        }),
      }),
    );
  });

  it('calls EvoLink DeepSeek V4 with its OpenAI-compatible protocol', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '  Specific useful observation.  ' } }],
    }), { status: 200 }));
    const client = new AiClient(fetcher);

    await expect(client.generate({
      provider: 'evolink-deepseek-v4',
      model: 'deepseek-v4-flash',
      baseUrl: 'https://direct.evolink.ai/v1',
      apiKey: 'test-secret',
      prompt: 'Write one comment.',
    })).resolves.toBe('Specific useful observation.');

    expect(fetcher).toHaveBeenCalledWith(
      'https://direct.evolink.ai/v1/chat/completions',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-secret',
        },
        body: JSON.stringify({
          model: 'deepseek-v4-flash',
          messages: [{ role: 'user', content: 'Write one comment.' }],
          temperature: 0.7,
          thinking: { type: 'disabled' },
        }),
      }),
    );
  });

  it.each([
    ['gemini', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-model', 'Gemini', 401, 'authentication'],
    ['openai-compatible', 'https://ai.example/v1', 'openai-model', 'AI', 429, 'rate_limit'],
  ] as const)(
    'returns structured recoverable HTTP errors for %s',
    async (provider, baseUrl, model, label, status, category) => {
      const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
        error: { message: 'upstream detail containing secret' },
      }), { status }));
      const client = new AiClient(fetcher);

      const error = await client.generate({
        provider,
        model,
        baseUrl,
        apiKey: 'secret',
        prompt: 'Write one comment.',
      }).catch((cause: unknown) => cause);

      expect(error).toBeInstanceOf(AiRequestError);
      expect(error).toMatchObject({
        provider,
        model,
        host: new URL(baseUrl).host,
        status,
        category,
      });
      expect(String(error)).toContain(label);
      expect(String(error)).not.toContain('secret');
    },
  );

  it.each([
    [400, 'EvoLink 请求配置无效', 'invalid_request'],
    [401, 'EvoLink API Key 无效或已过期', 'authentication'],
    [402, 'EvoLink 余额或配额不足', 'quota'],
    [429, 'EvoLink 请求过于频繁，请稍后重试', 'rate_limit'],
    [503, 'EvoLink 服务暂时不可用，请稍后重试', 'service_unavailable'],
  ])(
    'returns a sanitized EvoLink error for HTTP %s',
    async (status, message, category) => {
      const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({
        error: { message: 'upstream detail containing test-secret' },
      }), { status }));
      const client = new AiClient(fetcher);

      const result = client.generate({
        provider: 'evolink-deepseek-v4',
        model: 'deepseek-v4-flash',
        baseUrl: 'https://direct.evolink.ai/v1',
        apiKey: 'test-secret',
        prompt: 'Write one comment.',
      });

      const error = await result.catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(AiRequestError);
      expect(error).toMatchObject({
        message,
        provider: 'evolink-deepseek-v4',
        model: 'deepseek-v4-flash',
        host: 'direct.evolink.ai',
        status,
        category,
      });
      expect(String(error)).not.toContain('test-secret');
    },
  );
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
    expect(validateComment(comment, qualityContext)).toEqual({
      ok: false,
      code,
      codes: [code],
    });
  });

  it('accepts a specific, relevant-looking comment', () => {
    expect(validateComment(
      'Looking two moves ahead is a useful way to keep the corner tiles available.',
      qualityContext,
    )).toEqual({ ok: true, codes: [] });
  });
});

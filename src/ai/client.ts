import { z } from 'zod';
import { createAiHttpError } from './errors';
import type { AiProvider } from './providers';

export interface GenerateRequest {
  provider: AiProvider;
  model: string;
  baseUrl: string;
  apiKey: string;
  prompt: string;
}

const geminiResponseSchema = z.object({
  candidates: z.array(z.object({
    content: z.object({
      parts: z.array(z.object({ text: z.string() })),
    }),
  })).min(1),
});

const openAiResponseSchema = z.object({
  choices: z.array(z.object({
    message: z.object({ content: z.string() }),
  })).min(1),
});

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

export class AiClient {
  constructor(
    private readonly fetcher: typeof fetch = (
      input,
      init,
    ) => globalThis.fetch(input, init),
  ) {}

  async generate(request: GenerateRequest): Promise<string> {
    const response = request.provider === 'gemini'
      ? await this.callGemini(request)
      : request.provider === 'evolink-deepseek-v4'
        ? await this.callEvoLink(request)
        : await this.callOpenAiCompatible(request);
    if (!response.ok) {
      throw createAiHttpError(request, response.status);
    }
    const json: unknown = await response.json();
    const text = request.provider === 'gemini'
      ? geminiResponseSchema.parse(json).candidates[0]!.content.parts
        .map((part) => part.text).join('')
      : openAiResponseSchema.parse(json).choices[0]!.message.content;
    // An empty successful response is a per-output quality failure, not a
    // transport/configuration failure. Return it to CommentGenerator so its
    // bounded three-attempt validation loop can retry and report `empty`.
    return text.trim();
  }

  private callGemini(request: GenerateRequest): Promise<Response> {
    return this.fetcher(
      joinUrl(request.baseUrl, `models/${encodeURIComponent(request.model)}:generateContent`),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': request.apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
        }),
      },
    );
  }

  private callOpenAiCompatible(request: GenerateRequest): Promise<Response> {
    return this.callChatCompletions(request);
  }

  private callEvoLink(request: GenerateRequest): Promise<Response> {
    return this.callChatCompletions(request, {
      thinking: { type: 'disabled' },
    });
  }

  private callChatCompletions(
    request: GenerateRequest,
    providerOptions: Record<string, unknown> = {},
  ): Promise<Response> {
    return this.fetcher(joinUrl(request.baseUrl, 'chat/completions'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${request.apiKey}`,
      },
      body: JSON.stringify({
        model: request.model,
        messages: [{ role: 'user', content: request.prompt }],
        temperature: 0.7,
        ...providerOptions,
      }),
    });
  }
}

import { describe, expect, it, vi } from 'vitest';
import type { AiClient } from '../../src/ai/client';
import type { CandidateAnalysis } from '../../src/candidate/contracts';
import type { BacklinkQueueRow } from '../../src/core/models';
import type { ProjectProfile } from '../../src/projects/profile';
import {
  CommentGenerator,
  CommentQualityError,
} from '../../src/workflow/comment-generator';

const profile: ProjectProfile = {
  id: 'project-1',
  schemaVersion: 2,
  profileRevision: 1,
  title: 'Arcade Atlas',
  url: 'https://games.example/',
  description: 'Browser strategy games',
  anchorText: 'Arcade strategy guide',
  email: 'editor@example.com',
  needsAnchor: false,
  legacyAllowBodyLinkFallback: true,
  legacySpamDomainTokens: [],
};

const analysis: CandidateAnalysis = {
  publishable: true,
  skipReason: '',
  title: 'Planning the next two turns',
  text: 'The article explains how preserving several options improves later decisions.',
  language: 'en',
  languageConfidence: 1,
  existingComments: [],
  discoveredDomains: [],
  latestCommentAt: '2026-07-20T00:00:00.000Z',
  warnings: [],
  formCount: 0,
  linkPlacement: 'website_field',
  form: null,
  pageIdentity: {
    finalUrl: 'https://blog.example/post',
    origin: 'https://blog.example',
    pageInstanceToken: 'document-token',
    articleFingerprint: 'article-fingerprint',
    formFingerprint: 'form-fingerprint',
  },
};

const settings = {
  provider: 'openai-compatible' as const,
  model: 'model-test',
  baseUrl: 'https://ai.example/v1',
  apiKey: 'controlled-test-key',
};

describe('CommentGenerator bounded quality retries', () => {
  it('retries an empty successful provider output and returns a later valid draft', async () => {
    const generate = vi.fn()
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce(JSON.stringify({
        comment: 'Preserving several options makes the two-turn planning advice much more practical.',
        translationZh: '保留多个选择，让提前两步规划的建议更具可操作性。',
        language: 'en',
      }));
    const generator = new CommentGenerator({ generate } as unknown as AiClient);

    await expect(generator.generate(
      {} as BacklinkQueueRow,
      analysis,
      profile,
      settings,
    )).resolves.toContain('two-turn planning');
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('returns an original-language comment plus a review-only Chinese translation', async () => {
    const generate = vi.fn().mockResolvedValue(JSON.stringify({
      comment: 'Preserving several options makes the two-turn planning advice much more practical.',
      translationZh: '保留多个选择，让提前两步规划的建议更具可操作性。',
      language: 'en',
    }));
    const generator = new CommentGenerator({ generate } as unknown as AiClient);

    await expect(generator.generateBilingual(
      {} as BacklinkQueueRow,
      analysis,
      profile,
      settings,
      'Reviewer-edited article context about planning two turns ahead.',
    )).resolves.toEqual({
      comment: 'Preserving several options makes the two-turn planning advice much more practical.',
      translationZh: '保留多个选择，让提前两步规划的建议更具可操作性。',
      language: 'en',
    });
    expect(generate.mock.calls[0]?.[0].prompt).toContain(
      'Reviewer-edited article context about planning two turns ahead.',
    );
  });

  it('rejects fenced JSON and a response whose language does not match the page', async () => {
    const generate = vi.fn()
      .mockResolvedValueOnce('```json\n{"comment":"Specific response.","translationZh":"具体回复。","language":"en"}\n```')
      .mockResolvedValueOnce(JSON.stringify({
        comment: 'Une réponse précise qui développe le conseil de planification.',
        translationZh: '一条具体展开规划建议的回复。',
        language: 'fr',
      }))
      .mockResolvedValueOnce(JSON.stringify({
        comment: 'Another specific response about preserving planning options.',
        translationZh: '另一条关于保留规划选择的具体回复。',
        language: 'en',
      }));
    const generator = new CommentGenerator({ generate } as unknown as AiClient);

    await expect(generator.generateBilingual(
      {} as BacklinkQueueRow,
      analysis,
      profile,
      settings,
    )).resolves.toMatchObject({ language: 'en' });
    expect(generate).toHaveBeenCalledTimes(3);
  });

  it('reports three empty attempts as one row quality failure', async () => {
    const generate = vi.fn().mockResolvedValue('');
    const generator = new CommentGenerator({ generate } as unknown as AiClient);

    const error = await generator.generate(
      {} as BacklinkQueueRow,
      analysis,
      profile,
      settings,
    ).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(CommentQualityError);
    expect(error).toMatchObject({ codes: ['empty', 'empty', 'empty'] });
    expect(generate).toHaveBeenCalledTimes(3);
  });
});

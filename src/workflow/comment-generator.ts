import { AiClient } from '../ai/client';
import { buildCommentPrompt } from '../ai/prompt';
import { validateComment } from '../ai/quality';
import type { CandidateAnalysis } from '../candidate/contracts';
import type { BacklinkQueueRow, ProjectConfig } from '../core/models';

export class CommentGenerator {
  constructor(
    private readonly client: AiClient,
    private readonly getApiKey: () => Promise<string>,
  ) {}

  async generate(
    _task: BacklinkQueueRow,
    analysis: CandidateAnalysis,
    project: ProjectConfig,
  ): Promise<string> {
    const apiKey = await this.getApiKey();
    if (!apiKey) throw new Error('AI API key is not configured');

    const prompt = buildCommentPrompt({ project, candidate: analysis });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const comment = await this.client.generate({
        provider: project.aiProvider,
        model: project.model,
        baseUrl: project.apiBaseUrl,
        apiKey,
        prompt: attempt === 0
          ? prompt
          : `${prompt}\nPrevious output failed quality checks. Write a different comment.`,
      });
      const quality = validateComment(comment, {
        minLength: 20,
        maxLength: 1_000,
        language: project.language,
        bannedPhrases: ['buy now', 'limited offer', 'click here'],
        existingComments: analysis.existingComments,
        previousComments: [],
      });
      if (quality.ok) return comment;
    }
    throw new Error('AI comment failed quality checks after three attempts');
  }
}

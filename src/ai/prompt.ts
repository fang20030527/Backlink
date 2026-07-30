import type { CandidateAnalysis } from '../candidate/contracts';
import type { ProjectConfig } from '../core/models';

export interface CommentPromptInput {
  project: ProjectConfig;
  candidate: CandidateAnalysis;
}

export function buildCommentPrompt({
  project,
  candidate,
}: CommentPromptInput): string {
  const examples = candidate.existingComments.slice(0, 5)
    .map((comment) => `- ${comment}`)
    .join('\n');

  return [
    'Write exactly one authentic blog comment.',
    `Language: ${project.language}`,
    `Style: ${project.commentStyle}`,
    `Site context: ${project.siteDescription}`,
    `Relevant topics: ${project.keywords.join(', ')}`,
    `Article title: ${candidate.title}`,
    `Article summary: ${candidate.text.slice(0, 4_000)}`,
    examples ? `Existing comments for context:\n${examples}` : '',
    'Requirements:',
    '- Respond to a specific idea in the article.',
    '- Return plain text only, with no Markdown.',
    '- Do not invent personal experience or unverifiable claims.',
    '- Do not use generic praise, keyword stuffing, or sales language.',
    '- Do not include any URL or link; link placement is handled separately.',
  ].filter(Boolean).join('\n');
}

import type { CommentFormMap } from '../candidate/contracts';

export type BodyLinkFormat = 'html' | 'markdown' | 'plain';

export interface BodyLinkInput {
  format: BodyLinkFormat;
  url: string;
  anchorText: string;
}

const EXISTING_LINK = /https?:\/\/|www\.|<a\b[^>]*href\s*=|\[[^\]]+\]\([^)]+\)/i;

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function linkText(input: BodyLinkInput): string {
  if (input.format === 'html') {
    return `<a href="${escapeHtml(input.url)}">${escapeHtml(input.anchorText)}</a>`;
  }
  if (input.format === 'markdown') {
    const label = input.anchorText.replaceAll('[', '\\[').replaceAll(']', '\\]');
    return `[${label}](${input.url})`;
  }
  return input.url;
}

export function renderSingleBodyLink(
  comment: string,
  input: BodyLinkInput,
): string {
  const prose = comment.trim();
  if (!prose) throw new Error('评论正文不能为空');
  if (EXISTING_LINK.test(prose)) {
    throw new Error('评论正文已包含链接');
  }
  const link = linkText(input);
  const sentences = prose.match(/[^.!?。！？]+[.!?。！？]?/gu)
    ?.map((sentence) => sentence.trim())
    .filter(Boolean) ?? [prose];
  const insertionIndex = Math.max(1, Math.ceil(sentences.length / 2));
  sentences.splice(insertionIndex, 0, link);
  return sentences.join(' ');
}

export function formatForAdapter(
  adapter: CommentFormMap['adapter'],
): BodyLinkFormat {
  return adapter === 'wordpress' ? 'html' : 'plain';
}

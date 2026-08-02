import { containsAnyLinkSyntax } from '../core/link-syntax';


export interface BodyLinkInput {
  url: string;
  anchorText: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function renderSingleBodyLink(
  comment: string,
  input: BodyLinkInput,
): string {
  const prose = comment.trim();
  if (!prose) throw new Error('评论正文不能为空');
  if (containsAnyLinkSyntax(prose)) throw new Error('评论正文已包含链接');
  const link = `<a href="${escapeHtml(input.url)}">${escapeHtml(input.anchorText)}</a>`;
  const sentences = prose.match(/[^.!?。！？]+[.!?。！？]?/gu)
    ?.map((sentence) => sentence.trim())
    .filter(Boolean) ?? [prose];
  const insertionIndex = Math.max(1, Math.ceil(sentences.length / 2));
  sentences.splice(insertionIndex, 0, link);
  return sentences.join(' ');
}

const HTTP_URL = /\bhttps?:\/\/[^\s<>()]+/iu;
const PROTOCOL_RELATIVE_URL = /(?:^|[\s('"`])\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::\d{2,5})?(?:[/?#][^\s<>()]*)?/iu;
const WWW_URL = /\bwww\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?:[/?#][^\s<>()]*)?/iu;
const MAILTO_URL = /\bmailto:[^\s<>()]+/iu;
const BARE_DOMAIN = /(?:^|[^\p{L}\p{N}@_-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::\d{2,5})?(?:[/?#][^\s<>()]*)?/iu;
const EMAIL_ADDRESS = /\b[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+\b/iu;
const HTML_TAG = /<\/?[a-z][^>]*>/iu;
const MARKDOWN_INLINE_LINK = /!?\[[^\]\r\n]+\]\([^\)\r\n]+\)/u;
const MARKDOWN_REFERENCE_LINK = /!?\[[^\]\r\n]+\]\[[^\]\r\n]*\]/u;
const MARKDOWN_REFERENCE_DEFINITION = /^\s{0,3}\[[^\]\r\n]+\]:\s*\S+/mu;
const MARKDOWN_AUTOLINK = /<(?:https?:\/\/|mailto:)[^>]+>/iu;

export function containsUrlSyntax(value: string): boolean {
  return HTTP_URL.test(value)
    || PROTOCOL_RELATIVE_URL.test(value)
    || WWW_URL.test(value)
    || MAILTO_URL.test(value)
    || BARE_DOMAIN.test(value);
}

export function containsEmailSyntax(value: string): boolean {
  return EMAIL_ADDRESS.test(value);
}

export function containsHtmlSyntax(value: string): boolean {
  return HTML_TAG.test(value);
}

export function containsMarkdownLinkSyntax(value: string): boolean {
  return MARKDOWN_INLINE_LINK.test(value)
    || MARKDOWN_REFERENCE_LINK.test(value)
    || MARKDOWN_REFERENCE_DEFINITION.test(value)
    || MARKDOWN_AUTOLINK.test(value);
}

export function containsAnyLinkSyntax(value: string): boolean {
  return containsUrlSyntax(value)
    || containsEmailSyntax(value)
    || containsHtmlSyntax(value)
    || containsMarkdownLinkSyntax(value);
}

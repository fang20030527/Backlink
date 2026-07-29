const PART_SEPARATOR = '\u001f';

export async function stableId(parts: string[]): Promise<string> {
  const input = new TextEncoder().encode(parts.join(PART_SEPARATOR));
  const digest = await crypto.subtle.digest('SHA-256', input);

  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

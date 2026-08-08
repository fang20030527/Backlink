import { sha256 as portableSha256 } from '@noble/hashes/sha2.js';

const PART_SEPARATOR = '\u001f';

async function sha256(input: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return portableSha256(input);
  return new Uint8Array(await subtle.digest('SHA-256', input));
}

function hex(bytes: Uint8Array): string {
  return [...bytes]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function stableId(parts: string[]): Promise<string> {
  const input = new TextEncoder().encode(parts.join(PART_SEPARATOR));
  return hex(await sha256(input));
}

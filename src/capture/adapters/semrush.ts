import { z } from 'zod';
import { normalizeDomain, normalizeUrl } from '../../core/normalize';
import type { CaptureAdapter, CapturedBacklink } from '../contracts';

const responseSchema = z.object({
  data: z.object({
    rows: z.array(z.object({
      source_url: z.string(),
      source_domain: z.string().optional(),
    })),
  }),
});

function normalizeRows(rows: Array<{ source_url: string }>): CapturedBacklink[] {
  return rows.flatMap(({ source_url: sourceUrl }) => {
    try {
      const url = normalizeUrl(sourceUrl);
      return [{
        url,
        sourceDomain: normalizeDomain(url),
        sourceType: 'semrush' as const,
      }];
    } catch {
      return [];
    }
  });
}

export const semrushAdapter: CaptureAdapter = {
  provider: 'semrush',

  matches({ url, method }) {
    if (!['GET', 'POST'].includes(method.toUpperCase())) return false;
    try {
      const parsed = new URL(url, location.href);
      return parsed.hostname.endsWith('semrush.com')
        && /\/(?:analytics\/)?backlinks(?:\/|$)/.test(parsed.pathname);
    } catch {
      return false;
    }
  },

  parse(json) {
    const result = responseSchema.safeParse(json);
    if (!result.success) {
      throw new Error('Unsupported Semrush response');
    }
    return normalizeRows(result.data.data.rows);
  },
};

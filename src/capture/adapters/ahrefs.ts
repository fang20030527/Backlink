import { z } from 'zod';
import { normalizeDomain, normalizeUrl } from '../../core/normalize';
import type { CaptureAdapter, CapturedBacklink } from '../contracts';

const responseSchema = z.object({
  data: z.object({
    backlinks: z.array(z.object({
      urlFrom: z.string(),
      domainFrom: z.string().optional(),
    })),
  }),
});

function normalizeRows(rows: Array<{ urlFrom: string }>): CapturedBacklink[] {
  return rows.flatMap(({ urlFrom }) => {
    try {
      const url = normalizeUrl(urlFrom);
      return [{
        url,
        sourceDomain: normalizeDomain(url),
        sourceType: 'ahrefs' as const,
      }];
    } catch {
      return [];
    }
  });
}

export const ahrefsAdapter: CaptureAdapter = {
  provider: 'ahrefs',

  matches({ url, method }) {
    if (!['GET', 'POST'].includes(method.toUpperCase())) return false;
    try {
      const parsed = new URL(url, location.href);
      return parsed.hostname === 'app.ahrefs.com'
        && (
          parsed.pathname.includes('stGetFreeBacklinksList')
          || /\/backlinks(?:\/|$)/.test(parsed.pathname)
        );
    } catch {
      return false;
    }
  },

  parse(json) {
    const result = responseSchema.safeParse(json);
    if (!result.success) {
      throw new Error('Unsupported Ahrefs response');
    }
    return normalizeRows(result.data.data.backlinks);
  },
};

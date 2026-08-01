import type { CapturedSemrushRow } from './models';

export type SemrushFilterReason =
  | 'invalid_url'
  | 'non_text'
  | 'inactive'
  | 'lost'
  | 'spam_domain'
  | 'unsupported_resource'
  | 'non_article_url'
  | 'domain_probe_limit'
  | 'global_probe_limit'
  | 'domain_deduplicated';

export interface FilterDecision {
  keep: boolean;
  reason: SemrushFilterReason | '';
  ruleId: string;
}

interface SpamRule {
  id: string;
  matches(domain: string): boolean;
}

const GAMBLING_TOKENS = ['casino', 'poker', 'gambling', 'bet', 'slot'];
const ADULT_TOKENS = ['xxx', 'porn', 'sex', 'adult', 'escort'];
const PHARMA_TOKENS = [
  'viagra',
  'cialis',
  'pharmacy',
  'payday',
  'loan',
];
const FREE_TLDS = ['.tk', '.ml', '.ga', '.cf', '.gq'];

function containsAny(domain: string, tokens: readonly string[]): boolean {
  return tokens.some((token) => domain.includes(token));
}

const BUILT_IN_SPAM_RULES: readonly SpamRule[] = [
  {
    id: 'gambling_token',
    matches: (domain) => containsAny(domain, GAMBLING_TOKENS),
  },
  {
    id: 'adult_token',
    matches: (domain) => containsAny(domain, ADULT_TOKENS),
  },
  {
    id: 'pharma_finance_token',
    matches: (domain) => containsAny(domain, PHARMA_TOKENS),
  },
  {
    id: 'seo_link_farm',
    matches: (domain) => (
      domain.includes('seo')
      && containsAny(domain, ['service', 'buy', 'backlink', 'link'])
    ),
  },
  {
    id: 'free_tld',
    matches: (domain) => FREE_TLDS.some((tld) => domain.endsWith(tld)),
  },
  {
    id: 'machine_digits',
    matches: (domain) => /\d{5,}/.test(domain),
  },
  {
    id: 'abnormal_www_subdomain',
    matches: (domain) => /^(?:www1|www2|ww1)\./.test(domain),
  },
];

function normalizedDomain(row: CapturedSemrushRow, url: URL): string {
  return (row.sourceDomain || url.hostname).trim().toLowerCase()
    .replace(/\.+$/, '');
}

export function filterSemrushRow(
  row: CapturedSemrushRow,
  extraSpamTokens: readonly string[],
): FilterDecision {
  let url: URL;
  try {
    url = new URL(row.sourceUrl);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
  } catch {
    return { keep: false, reason: 'invalid_url', ruleId: 'invalid_url' };
  }

  if (row.linkType.trim().toLowerCase() !== 'text') {
    return { keep: false, reason: 'non_text', ruleId: 'link_type' };
  }
  if (row.activityStatus.trim().toLowerCase() === 'inactive') {
    return { keep: false, reason: 'inactive', ruleId: 'activity_status' };
  }
  if (
    row.activityStatus.trim().toLowerCase() === 'lost'
    || row.newLostStatus.trim().toLowerCase() === 'lost'
  ) {
    return { keep: false, reason: 'lost', ruleId: 'new_lost_status' };
  }

  const domain = normalizedDomain(row, url);
  for (const rule of BUILT_IN_SPAM_RULES) {
    if (rule.matches(domain)) {
      return { keep: false, reason: 'spam_domain', ruleId: rule.id };
    }
  }
  for (const rawToken of extraSpamTokens) {
    const token = rawToken.trim().toLowerCase();
    if (token && domain.includes(token)) {
      return {
        keep: false,
        reason: 'spam_domain',
        ruleId: `project_token:${token}`,
      };
    }
  }
  return { keep: true, reason: '', ruleId: '' };
}

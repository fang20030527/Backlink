import type { CapturedSemrushRow } from './models';

const ALIASES = {
  sourceUrl: ['source_url', 'sourceUrl', 'url_from', 'urlFrom', 'url'],
  sourceDomain: ['source_domain', 'sourceDomain', 'domain_from', 'domainFrom'],
  linkType: ['link_type', 'linkType', 'type'],
  activityStatus: ['status', 'activity_status', 'activityStatus', 'active'],
  newLostStatus: [
    'new_lost',
    'newLost',
    'new_lost_status',
    'record_status',
  ],
  authorityScore: [
    'authority_score',
    'authorityScore',
    'ascore',
    'domain_score',
  ],
  followType: ['follow_type', 'followType', 'nofollow', 'is_nofollow'],
} as const;

const RAW_METRIC_ALLOWLIST = new Set<string>([
  ...Object.values(ALIASES).flat(),
  'anchor',
  'first_seen',
  'last_seen',
  'target_url',
]);

type JsonRecord = Record<string, unknown>;

export class SemrushSchemaError extends Error {
  readonly shape: Record<string, string>;

  constructor(message: string, shape: Record<string, string>) {
    super(message);
    this.name = 'SemrushSchemaError';
    this.shape = shape;
  }
}

export function matchesSemrushBacklinkEndpoint(url: string): boolean {
  try {
    return new URL(url).pathname.toLowerCase().includes('/backlinks/webapi2');
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeShape(value: unknown): Record<string, string> {
  if (!isRecord(value)) return { root: typeof value };
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      Array.isArray(item) ? 'array' : item === null ? 'null' : typeof item,
    ]),
  );
}

function explicitRows(json: unknown): unknown[] {
  if (!isRecord(json)) {
    throw new SemrushSchemaError(
      'Unsupported Semrush response: expected an object',
      describeShape(json),
    );
  }

  const data = isRecord(json.data) ? json.data : null;
  const candidates = [
    data?.rows,
    data?.backlinks,
    json.rows,
    json.backlinks,
  ];
  const rows = candidates.find(Array.isArray);
  if (!rows) {
    throw new SemrushSchemaError(
      'Unsupported Semrush response: no explicit backlink array',
      describeShape(json),
    );
  }
  return rows;
}

function aliasValue(
  row: JsonRecord,
  aliases: readonly string[],
): unknown {
  for (const alias of aliases) {
    if (Object.hasOwn(row, alias)) return row[alias];
  }
  return undefined;
}

function normalizeString(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim().toLowerCase();
}

function normalizeActivity(value: unknown): string {
  if (value === true) return 'active';
  if (value === false) return 'inactive';
  return normalizeString(value);
}

function normalizeFollow(value: unknown): string {
  if (value === true || String(value).toLowerCase() === 'true') {
    return 'nofollow';
  }
  if (value === false || String(value).toLowerCase() === 'false') {
    return 'follow';
  }
  return normalizeString(value);
}

function normalizeAuthorityScore(value: unknown): number | null {
  if (value === '' || value === null || value === undefined) return null;
  const score = Number(value);
  return Number.isFinite(score) ? score : null;
}

function normalizeSourceDomain(value: unknown, sourceUrl: string): string {
  const explicit = normalizeString(value).replace(/\.+$/, '');
  if (explicit) return explicit;
  try {
    return new URL(sourceUrl).hostname.toLowerCase().replace(/\.+$/, '');
  } catch {
    return '';
  }
}

function safeRawMetrics(
  row: JsonRecord,
): Record<string, string | number | boolean | null> {
  const metrics: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(row)) {
    if (!RAW_METRIC_ALLOWLIST.has(key)) continue;
    if (
      typeof value === 'string'
      || typeof value === 'number'
      || typeof value === 'boolean'
      || value === null
    ) {
      metrics[key] = value;
    }
  }
  return metrics;
}

export function parseSemrushResponse(json: unknown): CapturedSemrushRow[] {
  const rows = explicitRows(json);
  const mapped: CapturedSemrushRow[] = [];
  let missingSourceUrls = 0;

  rows.forEach((value, sourceIndex) => {
    if (!isRecord(value)) {
      missingSourceUrls += 1;
      return;
    }
    const sourceUrl = String(
      aliasValue(value, ALIASES.sourceUrl) ?? '',
    ).trim();
    if (!sourceUrl) {
      missingSourceUrls += 1;
      return;
    }
    mapped.push({
      sourceUrl,
      sourceDomain: normalizeSourceDomain(
        aliasValue(value, ALIASES.sourceDomain),
        sourceUrl,
      ),
      linkType: normalizeString(aliasValue(value, ALIASES.linkType)),
      activityStatus: normalizeActivity(
        aliasValue(value, ALIASES.activityStatus),
      ),
      newLostStatus: normalizeString(
        aliasValue(value, ALIASES.newLostStatus),
      ),
      authorityScore: normalizeAuthorityScore(
        aliasValue(value, ALIASES.authorityScore),
      ),
      followType: normalizeFollow(aliasValue(value, ALIASES.followType)),
      rawMetrics: safeRawMetrics(value),
      sourceIndex,
    });
  });

  if (rows.length > 0 && mapped.length === 0) {
    throw new SemrushSchemaError(
      'Unsupported Semrush response: source URL cannot be mapped',
      {
        ...describeShape(json),
        missingSourceUrls: String(missingSourceUrls),
      },
    );
  }
  return mapped;
}

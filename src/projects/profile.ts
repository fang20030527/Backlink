import { z } from 'zod';
import { stableId } from '../core/ids';
import {
  containsHtmlSyntax,
  containsMarkdownLinkSyntax,
  containsUrlSyntax,
} from '../core/link-syntax';

const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/u;

export interface ProjectProfile {
  id: string;
  schemaVersion: 2;
  profileRevision: number;
  title: string;
  url: string;
  description: string;
  anchorText: string;
  email: string;
  needsAnchor: boolean;
  legacyAllowBodyLinkFallback: boolean;
  legacySpamDomainTokens: string[];
  legacyCollectionMaxRows?: number | undefined;
  legacyCollectionMaxPages?: number | undefined;
}

export interface ProjectProfileInput {
  id: string;
  title: string;
  url: string;
  description: string;
  anchorText: string;
  email: string;
}

export interface ProjectRecord {
  profile: ProjectProfile;
  raw: Record<string, unknown>;
  valid: boolean;
  error: string;
}

const trimmedText = z.string().transform((value) => value.trim());

function withoutControls(label: string) {
  return trimmedText.refine(
    (value) => !CONTROL_CHARACTER.test(value),
    `${label}不能包含控制字符`,
  );
}

const requiredText = (label: string) => withoutControls(label).pipe(
  z.string().min(1, `${label}不能为空`),
);

const projectUrlSchema = requiredText('URL').superRefine((value, context) => {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'URL 格式无效' });
    return;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'URL 只允许 HTTP 或 HTTPS',
    });
  }
  if (parsed.username || parsed.password) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'URL 不能包含 credentials（用户名或密码）',
    });
  }
});

const anchorTextSchema = requiredText('锚文本').superRefine((value, context) => {
  if (containsUrlSyntax(value)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: '锚文本不能包含 URL',
    });
  }
  if (containsHtmlSyntax(value)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: '锚文本不能包含 HTML',
    });
  }
  if (containsMarkdownLinkSyntax(value)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: '锚文本不能包含 Markdown 链接',
    });
  }
});

const projectInputSchema: z.ZodType<ProjectProfileInput> = z.object({
  id: requiredText('项目 ID'),
  title: requiredText('标题'),
  url: projectUrlSchema,
  description: requiredText('描述'),
  anchorText: anchorTextSchema,
  email: requiredText('邮箱').pipe(z.string().email('邮箱格式无效')),
});

const legacyBaseSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().optional(),
  name: z.string().optional(),
  authorName: z.string().optional(),
  url: z.string().optional(),
  siteUrl: z.string().optional(),
  description: z.string().optional(),
  siteDescription: z.string().optional(),
  anchorText: z.string().optional(),
  email: z.string().optional(),
  authorEmail: z.string().optional(),
  schemaVersion: z.number().optional(),
  profileRevision: z.number().int().positive().optional(),
  allowBodyLinkFallback: z.boolean().optional(),
  extraSpamDomainTokens: z.array(z.string()).optional(),
  legacySpamDomainTokens: z.array(z.string()).optional(),
  collectionMaxRows: z.unknown().optional(),
  collectionMaxPages: z.unknown().optional(),
}).passthrough();

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean))];
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value > 0
    ? value
    : undefined;
}

function invalidId(raw: unknown): string {
  const serialized = (() => {
    try {
      return JSON.stringify(raw) ?? String(raw);
    } catch {
      return String(raw);
    }
  })();
  let hash = 2166136261;
  for (const character of serialized) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return `invalid-project-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function validateMigratedProfile(profile: ProjectProfile): string {
  try {
    const base = {
      id: profile.id,
      title: profile.title,
      url: profile.url,
      description: profile.description,
      anchorText: profile.anchorText || 'temporary-anchor-for-validation',
      email: profile.email,
    };
    projectInputSchema.parse(base);
    if (profile.anchorText) anchorTextSchema.parse(profile.anchorText);
    return '';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export function validateProjectInput(
  input: ProjectProfileInput,
): ProjectProfileInput {
  return projectInputSchema.parse(input);
}

export function normalizeProjectRecord(raw: unknown): ProjectRecord {
  const parsed = legacyBaseSchema.safeParse(raw);
  const rawRecord = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? { ...(raw as Record<string, unknown>) }
    : {};
  if (!parsed.success) {
    const id = text(rawRecord.id) || invalidId(raw);
    return {
      profile: {
        id,
        schemaVersion: 2,
        profileRevision: 1,
        title: text(rawRecord.title) || text(rawRecord.name) || text(rawRecord.authorName),
        url: text(rawRecord.url) || text(rawRecord.siteUrl),
        description: text(rawRecord.description) || text(rawRecord.siteDescription),
        anchorText: text(rawRecord.anchorText),
        email: text(rawRecord.email) || text(rawRecord.authorEmail),
        needsAnchor: !text(rawRecord.anchorText),
        legacyAllowBodyLinkFallback:
          rawRecord.allowBodyLinkFallback !== false,
        legacySpamDomainTokens: stringArray(
          rawRecord.legacySpamDomainTokens ?? rawRecord.extraSpamDomainTokens,
        ),
        legacyCollectionMaxRows: positiveInteger(
          rawRecord.collectionMaxRows,
        ),
        legacyCollectionMaxPages: positiveInteger(
          rawRecord.collectionMaxPages,
        ),
      },
      raw: rawRecord,
      valid: false,
      error: parsed.error.issues.map((issue) => issue.message).join('; '),
    };
  }

  const value = parsed.data;
  const isV2 = value.schemaVersion === 2;
  // Legacy records use `name` as the project/brand title. Only fall back to
  // the old author nickname when `name` is absent. A real V2 record owns the
  // new field names and may use the compatibility aliases only as fallback.
  const title = isV2
    ? text(value.title) || text(value.name) || text(value.authorName)
    : text(value.name) || text(value.authorName) || text(value.title);
  const anchorText = text(value.anchorText);
  const profile: ProjectProfile = {
    id: value.id,
    schemaVersion: 2,
    profileRevision: value.profileRevision ?? 1,
    title,
    url: isV2
      ? text(value.url) || text(value.siteUrl)
      : text(value.siteUrl) || text(value.url),
    description: isV2
      ? text(value.description) || text(value.siteDescription)
      : text(value.siteDescription) || text(value.description),
    anchorText,
    email: isV2
      ? text(value.email) || text(value.authorEmail)
      : text(value.authorEmail) || text(value.email),
    needsAnchor: anchorText.length === 0,
    legacyAllowBodyLinkFallback: value.allowBodyLinkFallback !== false,
    legacySpamDomainTokens: stringArray(
      value.legacySpamDomainTokens ?? value.extraSpamDomainTokens,
    ),
    legacyCollectionMaxRows: positiveInteger(value.collectionMaxRows),
    legacyCollectionMaxPages: positiveInteger(value.collectionMaxPages),
  };
  const error = validateMigratedProfile(profile);
  return {
    profile,
    raw: rawRecord,
    valid: error.length === 0,
    error,
  };
}

export async function profileDigest(profile: ProjectProfile): Promise<string> {
  return stableId([
    profile.id,
    String(profile.schemaVersion),
    profile.title,
    profile.url,
    profile.description,
    profile.anchorText,
    profile.email,
  ]);
}

export function isCompleteProjectProfile(
  record: ProjectRecord | undefined,
): record is ProjectRecord & { valid: true } {
  return Boolean(record?.valid && !record.profile.needsAnchor);
}

import { z } from 'zod';
import type {
  CandidatePageIdentity,
  FillFormMap,
} from '../candidate/contracts';
import type { LinkPlacement } from '../core/models';
import type { StorageAreaLike } from '../platform/storage-area';
import type { SubmissionOutcome, SubmissionSignals } from '../publish/verify';
import type { StoreRef } from '../storage/contracts';

const AUDITS_KEY = 'auditRecords';

export interface FillReceipt {
  filledAt: string;
  tabId: number;
  pageInstanceToken: string;
  finalUrl: string;
  formFingerprint: string;
  finalCommentDigest: string;
  allFieldsWritten: true;
}


export interface ManualVerificationReceipt {
  verifiedAt: string;
  logId: string;
  result: SubmissionOutcome['result'];
  resultUrl: string;
}

export interface AuditRecordV2 {
  schemaVersion: 2;
  id: string;
  projectId: string;
  storeRef: StoreRef;
  profileRevision: number;
  profileDigest: string;
  requestedUrl: string;
  finalUrl: string;
  origin: string;
  tabId: number;
  pageInstanceToken: string;
  articleTitle: string;
  language: string;
  languageConfidence: number;
  excerpt: string;
  articleFingerprint: string;
  form: FillFormMap;
  formFingerprint: string;
  linkPlacement: LinkPlacement;
  commentBody: string;
  qualityCodes: string[];
  createdAt: string;
  updatedAt: string;
  fillReceipt?: FillReceipt | undefined;
  submissionBaseline?: SubmissionSignals | undefined;
  verificationReceipt?: ManualVerificationReceipt | undefined;
}

export interface AuditRecordV1 {
  schemaVersion: 1;
  id: string;
  projectId: string;
  requestedUrl: string;
  finalUrl: string;
  origin: string;
  articleTitle: string;
  language: string;
  excerpt: string;
  adapter: FillFormMap['adapter'] | '';
  commentBody: string;
  qualityCodes: string[];
  createdAt: string;
  filledAt: string;
  requiresRegeneration: true;
}

export type AuditRecord = AuditRecordV1 | AuditRecordV2;

const selectorsSchema = z.object({
  author: z.string().min(1),
  email: z.string().min(1),
  website: z.string().min(1).nullable(),
  comment: z.string().min(1),
});

export const fillFormMapSchema: z.ZodType<FillFormMap> = z.object({
  adapter: z.enum(['wordpress', 'generic']),
  confidence: z.number().min(0).max(1),
  actionUrl: z.string().min(1).optional(),
  method: z.enum(['get', 'post']).optional(),
  selectors: selectorsSchema,
});

const storeRefSchema: z.ZodType<StoreRef> = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('local') }),
  z.object({ mode: z.literal('google'), spreadsheetId: z.string().min(1) }),
]);

const signalSchema: z.ZodType<SubmissionSignals> = z.object({
  url: z.string().url(),
  successKind: z.enum(['none', 'success', 'moderation', 'other']),
  successFingerprint: z.string(),
  errorFingerprint: z.string(),
  commentCount: z.number().int().nonnegative(),
  submittedCommentFound: z.boolean().optional(),
  submittedLinkFound: z.boolean().optional(),
  timedOut: z.boolean().optional(),
});

const httpUrlSchema = z.string().url().refine((value) => {
  const protocol = new URL(value).protocol;
  return protocol === 'http:' || protocol === 'https:';
}, 'Only HTTP/HTTPS URLs are supported');

const receiptSchema: z.ZodType<FillReceipt> = z.object({
  filledAt: z.string().datetime(),
  tabId: z.number().int().nonnegative(),
  pageInstanceToken: z.string().min(1),
  finalUrl: z.string().url(),
  formFingerprint: z.string().min(1),
  finalCommentDigest: z.string().min(1),
  allFieldsWritten: z.literal(true),
});


const verificationReceiptSchema: z.ZodType<ManualVerificationReceipt> = z.object({
  verifiedAt: z.string().datetime(),
  logId: z.string().min(1),
  result: z.enum([
    'published',
    'pending_moderation',
    'comment_published_link_removed',
    'failed',
    'unknown',
  ]),
  resultUrl: httpUrlSchema,
});

const auditV2Schema: z.ZodType<AuditRecordV2> = z.object({
  schemaVersion: z.literal(2),
  id: z.string().min(1),
  projectId: z.string().min(1),
  storeRef: storeRefSchema,
  profileRevision: z.number().int().positive(),
  profileDigest: z.string().min(1),
  requestedUrl: httpUrlSchema,
  finalUrl: httpUrlSchema,
  origin: httpUrlSchema,
  tabId: z.number().int().nonnegative(),
  pageInstanceToken: z.string().min(1),
  articleTitle: z.string(),
  language: z.string().min(1),
  languageConfidence: z.number().min(0).max(1),
  excerpt: z.string(),
  articleFingerprint: z.string().min(1),
  form: fillFormMapSchema,
  formFingerprint: z.string().min(1),
  linkPlacement: z.enum(['website_field', 'body_link_fallback']),
  commentBody: z.string().min(1),
  qualityCodes: z.array(z.string()),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  fillReceipt: receiptSchema.optional(),
  submissionBaseline: signalSchema.optional(),
  verificationReceipt: verificationReceiptSchema.optional(),
}).superRefine((record, context) => {
  if (new URL(record.finalUrl).origin !== record.origin) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['origin'],
      message: 'Audit origin does not match final URL',
    });
  }
  if (record.form.actionUrl) {
    try {
      const action = new URL(record.form.actionUrl, record.finalUrl);
      if (
        (action.protocol !== 'http:' && action.protocol !== 'https:')
        || action.origin !== record.origin
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['form', 'actionUrl'],
          message: 'Comment form action must use the audited HTTP(S) Origin',
        });
      }
    } catch {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['form', 'actionUrl'],
        message: 'Comment form action URL is invalid',
      });
    }
  }
  const hasWebsite = Boolean(record.form.selectors.website);
  if (record.linkPlacement === 'website_field' && !hasWebsite) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['linkPlacement'],
      message: 'Website-field placement requires a website field',
    });
  }
  if (
    record.linkPlacement === 'body_link_fallback'
    && (hasWebsite || record.form.adapter !== 'wordpress')
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['linkPlacement'],
      message: 'Body-link fallback is restricted to WordPress without a website field',
    });
  }
});

function text(raw: Record<string, unknown>, key: string): string {
  return typeof raw[key] === 'string' ? raw[key] as string : '';
}

function validDateOrEpoch(value: string): string {
  return Number.isNaN(Date.parse(value)) ? new Date(0).toISOString() : value;
}


function legacyAudit(raw: Record<string, unknown>): AuditRecordV1 | null {
  const id = text(raw, 'id');
  const projectId = text(raw, 'projectId');
  const url = text(raw, 'url') || text(raw, 'requestedUrl');
  if (!id || !projectId || !url) return null;
  let origin = '';
  try {
    origin = new URL(url).origin;
  } catch {
    return null;
  }
  const form = raw.form && typeof raw.form === 'object'
    ? raw.form as Record<string, unknown>
    : {};
  const adapter = form.adapter === 'wordpress' || form.adapter === 'generic'
    ? form.adapter
    : '';
  return {
    schemaVersion: 1,
    id,
    projectId,
    requestedUrl: url,
    finalUrl: url,
    origin,
    articleTitle: text(raw, 'title'),
    language: text(raw, 'language') || 'und',
    excerpt: '',
    adapter,
    commentBody: text(raw, 'comment'),
    qualityCodes: Array.isArray(raw.checks)
      ? raw.checks.filter((value): value is string => typeof value === 'string')
      : [],
    createdAt: validDateOrEpoch(text(raw, 'createdAt')),
    filledAt: text(raw, 'filledAt'),
    requiresRegeneration: true,
  };
}

export function parseAuditRecord(raw: unknown): AuditRecord | null {
  const v2 = auditV2Schema.safeParse(raw);
  if (v2.success) return v2.data;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  // A record that explicitly claims the current schema must satisfy every V2
  // invariant. Never reinterpret damaged security context as a legacy record.
  if ((raw as Record<string, unknown>).schemaVersion === 2) return null;
  return legacyAudit(raw as Record<string, unknown>);
}

export function auditIdentity(record: AuditRecordV2): CandidatePageIdentity {
  return {
    finalUrl: record.finalUrl,
    origin: record.origin,
    pageInstanceToken: record.pageInstanceToken,
    articleFingerprint: record.articleFingerprint,
    formFingerprint: record.formFingerprint,
  };
}

function rawId(raw: unknown): string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return '';
  const id = (raw as Record<string, unknown>).id;
  return typeof id === 'string' ? id : '';
}

export class AuditStore {
  constructor(private readonly area: StorageAreaLike) {}

  private async rawList(): Promise<unknown[]> {
    const result = await this.area.get(AUDITS_KEY);
    return Array.isArray(result[AUDITS_KEY]) ? result[AUDITS_KEY] as unknown[] : [];
  }

  async list(): Promise<AuditRecord[]> {
    return (await this.rawList())
      .map(parseAuditRecord)
      .filter((record): record is AuditRecord => Boolean(record));
  }

  async get(id: string): Promise<AuditRecord | undefined> {
    return (await this.list()).find((record) => record.id === id);
  }

  async save(record: AuditRecordV2): Promise<void> {
    const validated = auditV2Schema.parse(record);
    const records = await this.rawList();
    await this.area.set({
      [AUDITS_KEY]: [
        ...records.filter((item) => rawId(item) !== validated.id),
        validated,
      ],
    });
  }

  async remove(id: string): Promise<void> {
    const records = await this.rawList();
    await this.area.set({
      [AUDITS_KEY]: records.filter((record) => rawId(record) !== id),
    });
  }
}

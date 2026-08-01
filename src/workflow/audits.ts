import { z } from 'zod';
import type { CommentFormMap } from '../candidate/contracts';
import type { StorageAreaLike } from '../platform/settings';
import type { SubmissionSignals } from '../publish/verify';

const AUDITS_KEY = 'auditRecords';

export interface AuditRecord {
  id: string;
  projectId: string;
  url: string;
  domain: string;
  language: string;
  adapter: CommentFormMap['adapter'];
  title: string;
  comment: string;
  checks: string[];
  form: CommentFormMap;
  submissionBaseline?: SubmissionSignals | undefined;
  filledAt?: string | undefined;
  createdAt: string;
}

const formSchema: z.ZodType<CommentFormMap> = z.object({
  adapter: z.enum(['wordpress', 'generic']),
  confidence: z.number().min(0).max(1),
  actionUrl: z.string().min(1).optional(),
  method: z.enum(['get', 'post']).optional(),
  selectors: z.object({
    author: z.string().min(1),
    email: z.string().min(1),
    website: z.string().min(1).nullable(),
    comment: z.string().min(1),
    submit: z.string().min(1),
  }),
});

const submissionSignalsSchema: z.ZodType<SubmissionSignals> = z.object({
  url: z.string().url(),
  successText: z.string(),
  errorText: z.string(),
  comments: z.array(z.string()),
  submittedCommentFound: z.boolean().optional(),
  submittedLinkFound: z.boolean().optional(),
  timedOut: z.boolean().optional(),
});

const auditRecordSchema: z.ZodType<AuditRecord> = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  url: z.string().url(),
  domain: z.string().min(1),
  language: z.string().min(1),
  adapter: z.enum(['wordpress', 'generic']),
  title: z.string(),
  comment: z.string().min(1),
  checks: z.array(z.string()),
  form: formSchema,
  submissionBaseline: submissionSignalsSchema.optional(),
  filledAt: z.string().datetime().optional(),
  createdAt: z.string().datetime(),
});

export class AuditStore {
  constructor(private readonly area: StorageAreaLike) {}

  async list(): Promise<AuditRecord[]> {
    const result = await this.area.get(AUDITS_KEY);
    return z.array(auditRecordSchema).parse(result[AUDITS_KEY] ?? []);
  }

  async get(id: string): Promise<AuditRecord | undefined> {
    return (await this.list()).find((record) => record.id === id);
  }

  async save(record: AuditRecord): Promise<void> {
    const validated = auditRecordSchema.parse(record);
    const records = await this.list();
    await this.area.set({
      [AUDITS_KEY]: [
        ...records.filter((item) => item.id !== validated.id),
        validated,
      ],
    });
  }

  async remove(id: string): Promise<void> {
    const records = await this.list();
    await this.area.set({
      [AUDITS_KEY]: records.filter((record) => record.id !== id),
    });
  }
}

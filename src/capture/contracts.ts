import { z } from 'zod';

export const capturedBacklinkSchema = z.object({
  url: z.string().url(),
  sourceDomain: z.string().min(1),
  sourceType: z.enum(['ahrefs', 'semrush']),
});

export type CapturedBacklink = z.infer<typeof capturedBacklinkSchema>;

export interface CapturedRequest {
  url: string;
  method: string;
  json: unknown;
}

export interface CaptureAdapter {
  readonly provider: CapturedBacklink['sourceType'];
  matches(request: Pick<CapturedRequest, 'url' | 'method'>): boolean;
  parse(json: unknown): CapturedBacklink[];
}

export interface MirrorCaptureEnvelope {
  type: 'MIRROR_CAPTURE';
  taskId: string;
  sessionId: string;
  origin: string;
  endpoint: string;
  json: unknown;
}

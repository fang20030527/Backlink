import { z } from 'zod';
import { capturedBacklinkSchema } from './contracts';

const bridgeMessageSchema = z.object({
  source: z.literal('backlink-workflow-capture'),
  version: z.literal(1),
  channel: z.string().uuid(),
  provider: z.enum(['ahrefs', 'semrush']),
  batch: z.array(capturedBacklinkSchema).max(5_000),
});

export type CaptureBridgeMessage = z.infer<typeof bridgeMessageSchema>;

function providerForOrigin(origin: string): 'ahrefs' | 'semrush' | null {
  try {
    const hostname = new URL(origin).hostname;
    if (hostname === 'app.ahrefs.com') return 'ahrefs';
    if (hostname === 'semrush.com' || hostname.endsWith('.semrush.com')) {
      return 'semrush';
    }
    return null;
  } catch {
    return null;
  }
}

export function parseCaptureBridgeMessage(
  value: unknown,
  origin: string,
): CaptureBridgeMessage | null {
  const parsed = bridgeMessageSchema.safeParse(value);
  if (!parsed.success) return null;
  return providerForOrigin(origin) === parsed.data.provider
    ? parsed.data
    : null;
}

import type { CapturedBacklink } from '../capture/contracts';

export interface CaptureBatchMessage {
  type: 'CAPTURE_BATCH';
  payload: {
    provider: 'ahrefs' | 'semrush';
    batch: CapturedBacklink[];
    pageUrl: string;
  };
}

export type RuntimeMessage = CaptureBatchMessage;

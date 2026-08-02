import type {
  BacklinkLibraryRecord,
  CollectionTask,
} from './models';
import type {
  CandidateAnalysis,
  CandidateProbePolicy,
} from '../candidate/contracts';
import type { MirrorCaptureEnvelope } from '../capture/contracts';
import type {
  MirrorLocatorKind,
  MirrorProfile,
} from '../platform/mirror-locators';

export interface MirrorCaptureSender {
  tab?: {
    id?: number | undefined;
    url?: string | undefined;
  } | undefined;
  frameId?: number | undefined;
}

export interface CollectionTaskStore {
  save(task: CollectionTask): Promise<void>;
  get(id: string): Promise<CollectionTask | null>;
  list(projectId?: string): Promise<CollectionTask[]>;
  remove(id: string): Promise<void>;
}

export interface BacklinkLibraryStore {
  upsert(rows: BacklinkLibraryRecord[]): Promise<void>;
  get(id: string): Promise<BacklinkLibraryRecord | null>;
  list(projectId?: string): Promise<BacklinkLibraryRecord[]>;
}

export interface MirrorTabDriver {
  select(tabId: number): Promise<{
    tabId: number;
    origin: string;
    title: string;
  }>;
  startCapture(input: {
    tabId: number;
    taskId: string;
    sessionId: string;
    origin: string;
    maxBytes: number;
  }): Promise<void>;
  queryDomain(tabId: number, domain: string): Promise<void>;
  nextPage(tabId: number): Promise<'clicked' | 'done'>;
  pickLocator(tabId: number, kind: MirrorLocatorKind): Promise<void>;
  validateCapture(
    message: MirrorCaptureEnvelope,
    sender: MirrorCaptureSender,
  ): Promise<boolean>;
  profile(origin: string): Promise<MirrorProfile | null>;
  resetProfile(origin: string): Promise<void>;
}

export interface CandidateProbe {
  probe(
    url: string,
    policy: CandidateProbePolicy,
  ): Promise<CandidateAnalysis>;
}

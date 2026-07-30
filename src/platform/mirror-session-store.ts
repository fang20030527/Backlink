export const ACTIVE_COLLECTION_SESSION_KEY = 'activeCollectionSession';

export interface ActiveCollectionSession {
  workTabId: number;
  taskId: string;
  sessionId: string;
  origin: string;
  maxBytes: number;
}

export interface StorageAreaLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

function isSession(value: unknown): value is ActiveCollectionSession {
  if (!value || typeof value !== 'object') return false;
  const input = value as Partial<ActiveCollectionSession>;
  return (
    typeof input.workTabId === 'number'
    && typeof input.taskId === 'string'
    && typeof input.sessionId === 'string'
    && typeof input.origin === 'string'
    && typeof input.maxBytes === 'number'
  );
}

export class MirrorSessionStore {
  constructor(private readonly area: StorageAreaLike) {}

  async get(): Promise<ActiveCollectionSession | null> {
    const stored = await this.area.get(ACTIVE_COLLECTION_SESSION_KEY);
    const session = stored[ACTIVE_COLLECTION_SESSION_KEY];
    return isSession(session) ? session : null;
  }

  async set(session: ActiveCollectionSession): Promise<void> {
    await this.area.set({ [ACTIVE_COLLECTION_SESSION_KEY]: session });
  }

  async clear(): Promise<void> {
    await this.area.remove(ACTIVE_COLLECTION_SESSION_KEY);
  }
}

import {
  emptyPublishingWorkspace,
  parsePublishingWorkspace,
  type PublishingWorkspaceState,
} from '../publishing/workbench';
import type { StorageAreaLike } from './storage-area';

const WORKSPACE_KEY = 'publishingWorkbenchStateV1';
const MAX_SESSIONS = 50;

function boundedState(
  state: PublishingWorkspaceState,
): PublishingWorkspaceState {
  const sessions = [...state.sessions]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, MAX_SESSIONS);
  const activeSessionId = sessions.some(({ id }) => (
    id === state.activeSessionId
  ))
    ? state.activeSessionId
    : sessions[0]?.id ?? '';
  return {
    schemaVersion: 1,
    activeSessionId,
    sessions,
  };
}

export class PublishingSessionStore {
  constructor(private readonly storage: StorageAreaLike) {}

  async get(): Promise<PublishingWorkspaceState> {
    const record = await this.storage.get(WORKSPACE_KEY);
    const parsed = parsePublishingWorkspace(record[WORKSPACE_KEY]);
    return parsed ? boundedState(parsed) : emptyPublishingWorkspace();
  }

  async save(state: PublishingWorkspaceState): Promise<void> {
    const bounded = boundedState(state);
    const parsed = parsePublishingWorkspace(bounded);
    if (!parsed) throw new Error('publishing_workspace_invalid');
    await this.storage.set({ [WORKSPACE_KEY]: parsed });
  }

  async clear(): Promise<void> {
    await this.storage.set({
      [WORKSPACE_KEY]: emptyPublishingWorkspace(),
    });
  }
}

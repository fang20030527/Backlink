import type { MirrorCaptureEnvelope } from '../src/capture/contracts';
import { AiClient } from '../src/ai/client';
import { CollectionService } from '../src/collection/service';
import { LocalDatabase } from '../src/local/database';
import { GoogleAuth } from '../src/platform/chrome';
import { ChromeDiagnosticStorage } from '../src/platform/chrome-storage';
import { CandidateTabGateway } from '../src/platform/candidate-tab';
import { CollectionController } from '../src/platform/collection-controller';
import { DiagnosticLog } from '../src/platform/diagnostics';
import { MirrorProfileStore } from '../src/platform/mirror-locators';
import {
  ChromeMirrorTabDriver,
  type MirrorChromeApi,
} from '../src/platform/mirror-tab';
import { MirrorSessionStore } from '../src/platform/mirror-session-store';
import { SettingsStore } from '../src/platform/settings';
import { PublishingController } from '../src/platform/publishing-controller';
import { PublishingSessionStore } from '../src/platform/publishing-session-store';
import {
  PublishingWorkbenchController,
} from '../src/platform/publishing-workbench-controller';
import { UiController } from '../src/platform/ui-controller';
import { WorkflowService } from '../src/platform/workflow-service';
import {
  RuntimeWorkflowStoreProvider,
} from '../src/platform/workflow-store-provider';
import { GoogleSheetsApi, GoogleSheetsClient } from '../src/sheets/client';
import { AuditStore } from '../src/workflow/audits';
import { CommentGenerator } from '../src/workflow/comment-generator';

const COLLECTION_RECOVERY_ALARM = 'backlink-collection-recovery';
const PUBLISHING_RECOVERY_ALARM = 'backlink-publishing-recovery';
const INSTANCE_ID_KEY = 'installationInstanceId';

async function installationInstanceId(): Promise<string> {
  const stored = await chrome.storage.local.get(INSTANCE_ID_KEY);
  const existing = stored[INSTANCE_ID_KEY];
  if (typeof existing === 'string' && existing) return existing;
  const created = crypto.randomUUID();
  await chrome.storage.local.set({ [INSTANCE_ID_KEY]: created });
  return created;
}

async function createRuntime() {
  const instanceId = await installationInstanceId();
  const settings = new SettingsStore(chrome.storage.local);
  const audits = new AuditStore(chrome.storage.local);
  const auth = new GoogleAuth();
  const api = new GoogleSheetsApi(new GoogleSheetsClient(auth));
  const localDatabase = new LocalDatabase();
  const stores = new RuntimeWorkflowStoreProvider(api, localDatabase);
  const candidate = new CandidateTabGateway();
  const diagnostics = new DiagnosticLog(new ChromeDiagnosticStorage());
  const sessions = new MirrorSessionStore(chrome.storage.local);
  const mirror = new ChromeMirrorTabDriver(
    chrome as unknown as MirrorChromeApi,
    sessions,
    new MirrorProfileStore(chrome.storage.local),
  );
  const workflow = new WorkflowService({
    instanceId,
    stores,
    settings,
    audits,
    candidate,
    diagnostics,
  });
  const collection = new CollectionService({
    stores,
    settings,
    mirror,
    sessions,
    candidate,
    diagnostics,
  });
  const collectionController = new CollectionController({
    collection,
    mirror,
  });
  const publishingController = new PublishingController({
    settings,
    workflow,
    localDatabase,
  });
  const publishingWorkbench = new PublishingWorkbenchController({
    instanceId,
    settings,
    stores,
    sessions: new PublishingSessionStore(chrome.storage.local),
    candidate,
    comments: new CommentGenerator(new AiClient()),
  });
  return {
    collection,
    diagnostics,
    workflow,
    ui: new UiController({
      auth,
      api,
      settings,
      audits,
      candidate,
      workflow,
      diagnostics,
      localDatabase,
      collection: collectionController,
      publishing: publishingController,
      publishingWorkbench,
    }),
  };
}

function mirrorCapture(message: unknown): MirrorCaptureEnvelope | null {
  if (!message || typeof message !== 'object') return null;
  const input = message as Record<string, unknown>;
  if (
    input.type !== 'MIRROR_CAPTURE'
    || typeof input.taskId !== 'string'
    || typeof input.sessionId !== 'string'
    || typeof input.origin !== 'string'
    || typeof input.endpoint !== 'string'
    || !Object.hasOwn(input, 'json')
  ) return null;
  return input as unknown as MirrorCaptureEnvelope;
}

export default defineBackground(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  void chrome.alarms.create(COLLECTION_RECOVERY_ALARM, {
    periodInMinutes: 1,
  });
  void chrome.alarms.create(PUBLISHING_RECOVERY_ALARM, {
    periodInMinutes: 1,
  });
  const runtime = createRuntime();

  chrome.runtime.onMessage.addListener(async (message, sender) => {
    const services = await runtime;
    try {
      const capture = mirrorCapture(message);
      if (capture) {
        const accepted = await services.collection.acceptCapture(
          capture,
          sender,
        );
        return { ok: accepted };
      }
      if (
        message?.type === 'UI_ACTION'
        && sender.url?.startsWith(chrome.runtime.getURL(''))
      ) {
        const data = await services.ui.dispatch(message.action, message.payload);
        return { ok: true, data };
      }
      return { ok: false, error: 'Unsupported runtime message' };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      await services.diagnostics.add('error', 'runtime_message_failed', {
        message: errorMessage,
      });
      return { ok: false, error: errorMessage };
    }
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === PUBLISHING_RECOVERY_ALARM) {
      void runtime.then(({ workflow }) => workflow.wake());
    }
    if (alarm.name === COLLECTION_RECOVERY_ALARM) {
      void runtime.then(({ collection }) => collection.wake());
    }
  });
});

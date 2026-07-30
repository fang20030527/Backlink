import { capturedBacklinkSchema } from '../src/capture/contracts';
import { LocalDatabase } from '../src/local/database';
import { GoogleAuth } from '../src/platform/chrome';
import {
  ChromeDiagnosticStorage,
  ChromeRateLimitStore,
} from '../src/platform/chrome-storage';
import { CandidateTabGateway } from '../src/platform/candidate-tab';
import { DiagnosticLog } from '../src/platform/diagnostics';
import { ChromeProviderTab } from '../src/platform/provider-tab';
import { SettingsStore } from '../src/platform/settings';
import { UiController } from '../src/platform/ui-controller';
import { WorkflowService } from '../src/platform/workflow-service';
import {
  RuntimeWorkflowStoreProvider,
} from '../src/platform/workflow-store-provider';
import { GoogleSheetsApi, GoogleSheetsClient } from '../src/sheets/client';
import { AuditStore } from '../src/workflow/audits';

const RECOVERY_ALARM = 'backlink-workflow-recovery';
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
  const settings = new SettingsStore(chrome.storage.local);
  const audits = new AuditStore(chrome.storage.local);
  const auth = new GoogleAuth();
  const api = new GoogleSheetsApi(new GoogleSheetsClient(auth));
  const localDatabase = new LocalDatabase();
  const stores = new RuntimeWorkflowStoreProvider(api, localDatabase);
  const candidate = new CandidateTabGateway();
  const diagnostics = new DiagnosticLog(new ChromeDiagnosticStorage());
  const workflow = new WorkflowService({
    instanceId: await installationInstanceId(),
    stores,
    settings,
    audits,
    candidate,
    providerTab: new ChromeProviderTab(),
    diagnostics,
    rateLimitStore: new ChromeRateLimitStore(),
  });
  return {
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
    }),
  };
}

function capturePayload(message: unknown) {
  const input = message as {
    type?: unknown;
    payload?: {
      provider?: unknown;
      batch?: unknown;
      pageUrl?: unknown;
    };
  };
  if (input.type !== 'CAPTURE_BATCH' || !input.payload) return null;
  if (
    input.payload.provider !== 'ahrefs'
    && input.payload.provider !== 'semrush'
  ) return null;
  const provider: 'ahrefs' | 'semrush' = input.payload.provider;
  if (typeof input.payload.pageUrl !== 'string') return null;
  const batch = capturedBacklinkSchema.array().max(5_000)
    .safeParse(input.payload.batch);
  return batch.success
    ? {
      provider,
      batch: batch.data,
      pageUrl: input.payload.pageUrl,
    }
    : null;
}

export default defineBackground(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  void chrome.alarms.create(RECOVERY_ALARM, { periodInMinutes: 1 });
  const runtime = createRuntime();

  chrome.runtime.onMessage.addListener(async (message, sender) => {
    const services = await runtime;
    try {
      const capture = capturePayload(message);
      if (capture) {
        await services.workflow.acceptCapture(capture);
        return { ok: true };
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
    if (alarm.name === RECOVERY_ALARM) {
      void runtime.then(({ workflow }) => workflow.wake());
    }
  });
});

import {
  PERSISTENT_MIRROR_CAPTURE_SOURCE,
  PERSISTENT_MIRROR_CAPTURE_TYPE,
  persistentCaptureEnvelope,
} from '../src/platform/mirror-persistent-capture';
import {
  MirrorSessionStore,
} from '../src/platform/mirror-session-store';

const BRIDGE_MARKER = '__backlinkPersistentMirrorBridgeInstalled__';

async function forwardPersistentCapture(event: MessageEvent): Promise<void> {
  if (event.source !== window || event.origin !== location.origin) return;
  const payload = event.data as Record<string, unknown> | null;
  if (
    !payload
    || payload.source !== PERSISTENT_MIRROR_CAPTURE_SOURCE
    || payload.type !== PERSISTENT_MIRROR_CAPTURE_TYPE
  ) return;
  const session = await new MirrorSessionStore(chrome.storage.local).get();
  if (!session) return;
  const envelope = persistentCaptureEnvelope(
    payload,
    session,
    event.origin,
  );
  if (!envelope) return;
  await chrome.runtime.sendMessage(envelope).catch(() => undefined);
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  registration: 'runtime',
  runAt: 'document_start',
  main() {
    const guard = globalThis as typeof globalThis & Record<string, unknown>;
    if (guard[BRIDGE_MARKER]) return;
    guard[BRIDGE_MARKER] = true;
    window.addEventListener('message', (event) => {
      void forwardPersistentCapture(event);
    });
  },
});

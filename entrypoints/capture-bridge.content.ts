import { parseCaptureBridgeMessage } from '../src/capture/bridge';

export default defineContentScript({
  matches: [
    'https://app.ahrefs.com/*',
    'https://*.semrush.com/*',
  ],
  runAt: 'document_start',
  main() {
    window.addEventListener('message', (event) => {
      if (event.source !== window) return;
      const message = parseCaptureBridgeMessage(event.data, event.origin);
      if (!message) return;

      void chrome.runtime.sendMessage({
        type: 'CAPTURE_BATCH',
        payload: {
          provider: message.provider,
          batch: message.batch,
          pageUrl: location.href,
        },
      }).catch(() => undefined);
    });
  },
});

import { ahrefsAdapter } from '../src/capture/adapters/ahrefs';
import { semrushAdapter } from '../src/capture/adapters/semrush';
import type { CaptureAdapter } from '../src/capture/contracts';
import { installNetworkCapture } from '../src/capture/patch-network';

const matches = [
  'https://app.ahrefs.com/*',
  'https://*.semrush.com/*',
];

function adapterForPage(): CaptureAdapter | null {
  if (location.hostname === 'app.ahrefs.com') return ahrefsAdapter;
  if (
    location.hostname === 'semrush.com'
    || location.hostname.endsWith('.semrush.com')
  ) {
    return semrushAdapter;
  }
  return null;
}

export default defineContentScript({
  matches,
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    const adapter = adapterForPage();
    if (!adapter) return;
    const channel = crypto.randomUUID();

    installNetworkCapture({
      maxBytes: 5_000_000,
      shouldInspect: (request) => adapter.matches(request),
      emit: ({ json }) => {
        try {
          const batch = adapter.parse(json);
          if (batch.length === 0) return;
          window.postMessage({
            source: 'backlink-workflow-capture',
            version: 1,
            channel,
            provider: adapter.provider,
            batch,
          }, location.origin);
        } catch {
          // Provider schema changes are surfaced by the isolated bridge diagnostics.
        }
      },
    });
  },
});

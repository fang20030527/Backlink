import type { MirrorCaptureEnvelope } from '../capture/contracts';
import type { ActiveCollectionSession } from './mirror-session-store';

export const PERSISTENT_MIRROR_CAPTURE_SOURCE =
  'backlink-persistent-mirror-capture';
export const PERSISTENT_MIRROR_CAPTURE_TYPE = 'MIRROR_CAPTURE_PAYLOAD';

const INSTALL_MARKER = '__backlinkPersistentMirrorCaptureInstalled__';
const MAX_CAPTURE_BYTES = 5_000_000;

export interface PersistentMirrorCapturePayload {
  source: typeof PERSISTENT_MIRROR_CAPTURE_SOURCE;
  type: typeof PERSISTENT_MIRROR_CAPTURE_TYPE;
  origin: string;
  endpoint: string;
  json: unknown;
}

function isSemrushBacklinkEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint, location.href);
    return (
      url.pathname.toLowerCase().includes('/backlinks/webapi2')
      && url.searchParams.get('action') === 'report'
      && url.searchParams.get('type') === 'backlinks'
    );
  } catch {
    return false;
  }
}

function captureBytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function postCapture(endpoint: string, json: unknown): void {
  const origin = location.origin;
  window.postMessage({
    source: PERSISTENT_MIRROR_CAPTURE_SOURCE,
    type: PERSISTENT_MIRROR_CAPTURE_TYPE,
    origin,
    endpoint: new URL(endpoint, location.href).href,
    json,
  } satisfies PersistentMirrorCapturePayload, origin);
}

async function captureFetchResponse(
  endpoint: string,
  response: Response,
): Promise<void> {
  if (!response.ok || !isSemrushBacklinkEndpoint(endpoint)) return;
  try {
    const text = await response.clone().text();
    if (captureBytes(text) > MAX_CAPTURE_BYTES) return;
    postCapture(endpoint, JSON.parse(text) as unknown);
  } catch {
    // Non-JSON or unreadable responses are ignored.
  }
}

function captureXhrResponse(request: XMLHttpRequest, endpoint: string): void {
  if (
    request.status < 200
    || request.status >= 300
    || !isSemrushBacklinkEndpoint(endpoint)
  ) return;
  try {
    if (request.responseType === 'json') {
      const json = request.response;
      if (json === null || typeof json !== 'object') return;
      const serialized = JSON.stringify(json);
      if (
        typeof serialized !== 'string'
        || captureBytes(serialized) > MAX_CAPTURE_BYTES
      ) return;
      postCapture(endpoint, json);
      return;
    }
    if (request.responseType !== '' && request.responseType !== 'text') return;
    const text = typeof request.responseText === 'string'
      ? request.responseText
      : '';
    if (captureBytes(text) > MAX_CAPTURE_BYTES) return;
    postCapture(endpoint, JSON.parse(text) as unknown);
  } catch {
    // Non-JSON or unreadable responses are ignored.
  }
}

export function installPersistentMirrorCaptureInMain(): void {
  const markedWindow = window as unknown as Window & Record<string, unknown>;
  if (markedWindow[INSTALL_MARKER]) return;
  markedWindow[INSTALL_MARKER] = true;

  const nativeFetch = window.fetch;
  window.fetch = async (...args) => {
    const response = await nativeFetch(...args);
    const endpoint = args[0] instanceof Request
      ? args[0].url
      : String(args[0]);
    void captureFetchResponse(endpoint, response);
    return response;
  };

  const nativeOpen = XMLHttpRequest.prototype.open;
  const endpointKey = '__backlinkPersistentMirrorEndpoint__';
  XMLHttpRequest.prototype.open = function patchedOpen(
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ): void {
    (this as XMLHttpRequest & Record<string, unknown>)[endpointKey] = String(url);
    (nativeOpen as unknown as (...args: unknown[]) => void).apply(
      this,
      [method, url, ...rest],
    );
  };

  const nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function patchedSend(
    body?: Document | XMLHttpRequestBodyInit | null,
  ): void {
    this.addEventListener('loadend', () => {
      const endpoint = (
        this as XMLHttpRequest & Record<string, unknown>
      )[endpointKey];
      if (typeof endpoint === 'string') captureXhrResponse(this, endpoint);
    }, { once: true });
    nativeSend.call(this, body);
  };
}

export function persistentCaptureEnvelope(
  payload: unknown,
  session: ActiveCollectionSession | null,
  eventOrigin: string,
): MirrorCaptureEnvelope | null {
  if (!session || !payload || typeof payload !== 'object') return null;
  const input = payload as Record<string, unknown>;
  if (
    input.source !== PERSISTENT_MIRROR_CAPTURE_SOURCE
    || input.type !== PERSISTENT_MIRROR_CAPTURE_TYPE
    || input.origin !== eventOrigin
    || input.origin !== session.origin
    || typeof input.endpoint !== 'string'
    || !Object.hasOwn(input, 'json')
  ) return null;
  return {
    type: 'MIRROR_CAPTURE',
    taskId: session.taskId,
    sessionId: session.sessionId,
    origin: session.origin,
    endpoint: input.endpoint,
    json: input.json,
  };
}

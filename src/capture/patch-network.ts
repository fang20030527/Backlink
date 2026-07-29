import type { CapturedRequest } from './contracts';

export interface NetworkCaptureOptions {
  shouldInspect(request: Pick<CapturedRequest, 'url' | 'method'>): boolean;
  emit(request: CapturedRequest): void;
  maxBytes: number;
}

interface XhrRequestDetails {
  method: string;
  url: string;
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function resolveFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

async function inspectFetchResponse(
  response: Response,
  details: XhrRequestDetails,
  options: NetworkCaptureOptions,
): Promise<void> {
  if (!response.ok || !options.shouldInspect(details)) return;
  const text = await response.clone().text();
  if (byteLength(text) > options.maxBytes) return;
  options.emit({ ...details, json: JSON.parse(text) });
}

function inspectXhrResponse(
  xhr: XMLHttpRequest,
  details: XhrRequestDetails,
  options: NetworkCaptureOptions,
): void {
  if (
    xhr.status < 200
    || xhr.status >= 300
    || !options.shouldInspect(details)
  ) {
    return;
  }

  if (xhr.responseType === 'json') {
    const serialized = JSON.stringify(xhr.response);
    if (byteLength(serialized) <= options.maxBytes) {
      options.emit({ ...details, json: xhr.response });
    }
    return;
  }

  if (xhr.responseType !== '' && xhr.responseType !== 'text') return;
  const text = xhr.responseText;
  if (byteLength(text) > options.maxBytes) return;
  options.emit({ ...details, json: JSON.parse(text) });
}

export function installNetworkCapture(
  options: NetworkCaptureOptions,
): () => void {
  const nativeFetch = window.fetch;
  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;
  const requests = new WeakMap<XMLHttpRequest, XhrRequestDetails>();

  window.fetch = async (input, init) => {
    const response = await nativeFetch.call(window, input, init);
    const details = {
      url: resolveFetchUrl(input),
      method: init?.method ?? (input instanceof Request ? input.method : 'GET'),
    };
    void inspectFetchResponse(response, details, options).catch(() => undefined);
    return response;
  };

  XMLHttpRequest.prototype.open = function open(
    method: string,
    url: string | URL,
    async: boolean = true,
    username?: string | null,
    password?: string | null,
  ): void {
    requests.set(this, { method, url: url.toString() });
    nativeOpen.call(this, method, url, async, username, password);
  };

  XMLHttpRequest.prototype.send = function send(
    body?: Document | XMLHttpRequestBodyInit | null,
  ): void {
    const details = requests.get(this);
    if (details) {
      this.addEventListener('load', () => {
        try {
          inspectXhrResponse(this, details, options);
        } catch {
          // A malformed or non-JSON response is intentionally ignored.
        }
      }, { once: true });
    }
    nativeSend.call(this, body);
  };

  return () => {
    window.fetch = nativeFetch;
    XMLHttpRequest.prototype.open = nativeOpen;
    XMLHttpRequest.prototype.send = nativeSend;
  };
}

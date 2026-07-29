import type { AiProvider } from './providers';

export type AiErrorCategory =
  | 'invalid_request'
  | 'authentication'
  | 'quota'
  | 'rate_limit'
  | 'service_unavailable'
  | 'http_error';

interface AiRequestMetadata {
  provider: AiProvider;
  model: string;
  baseUrl: string;
}

function errorDetails(status: number): {
  category: AiErrorCategory;
  message: string;
} {
  if (status === 400) {
    return { category: 'invalid_request', message: 'EvoLink 请求配置无效' };
  }
  if (status === 401) {
    return {
      category: 'authentication',
      message: 'EvoLink API Key 无效或已过期',
    };
  }
  if (status === 402) {
    return { category: 'quota', message: 'EvoLink 余额或配额不足' };
  }
  if (status === 429) {
    return {
      category: 'rate_limit',
      message: 'EvoLink 请求过于频繁，请稍后重试',
    };
  }
  if (status >= 500) {
    return {
      category: 'service_unavailable',
      message: 'EvoLink 服务暂时不可用，请稍后重试',
    };
  }
  return {
    category: 'http_error',
    message: `EvoLink 请求失败：HTTP ${status}`,
  };
}

export class AiRequestError extends Error {
  readonly host: string;
  readonly category: AiErrorCategory;

  constructor(
    readonly provider: AiProvider,
    readonly model: string,
    baseUrl: string,
    readonly status: number,
  ) {
    const details = errorDetails(status);
    super(details.message);
    this.name = 'AiRequestError';
    this.host = new URL(baseUrl).host;
    this.category = details.category;
  }
}

export function createAiHttpError(
  request: AiRequestMetadata,
  status: number,
): Error {
  if (request.provider !== 'evolink-deepseek-v4') {
    return new Error(`AI request failed: ${status}`);
  }
  return new AiRequestError(
    request.provider,
    request.model,
    request.baseUrl,
    status,
  );
}

export function toAiDiagnosticDetails(error: AiRequestError): {
  provider: AiProvider;
  model: string;
  host: string;
  status: number;
  category: AiErrorCategory;
} {
  return {
    provider: error.provider,
    model: error.model,
    host: error.host,
    status: error.status,
    category: error.category,
  };
}

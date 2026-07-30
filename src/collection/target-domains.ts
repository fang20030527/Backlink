function hostnameFromInput(value: string): string {
  const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(value)
    ? value
    : `https://${value}`;
  try {
    return new URL(candidate).hostname.toLowerCase().replace(/\.+$/, '');
  } catch {
    throw new Error(`无效目标域名：${value}`);
  }
}

function isDomainName(hostname: string): boolean {
  if (!hostname || hostname.length > 253 || !hostname.includes('.')) return false;
  return hostname.split('.').every((label) => (
    label.length > 0
    && label.length <= 63
    && /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/i.test(label)
  ));
}

export function normalizeTargetDomains(input: string): string[] {
  const domains = new Set<string>();
  for (const rawValue of input.split(/\r?\n/)) {
    const value = rawValue.trim();
    if (!value) continue;
    const hostname = hostnameFromInput(value);
    if (!isDomainName(hostname)) {
      throw new Error(`无效目标域名：${value}`);
    }
    domains.add(hostname);
  }
  if (domains.size === 0) {
    throw new Error('请至少输入一个目标域名');
  }
  return [...domains];
}

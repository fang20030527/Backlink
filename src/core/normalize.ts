const TRACKING_PARAMETER = /^(utm_.+|fbclid|gclid)$/i;

export function normalizeUrl(input: string): string {
  const url = new URL(input);
  url.hash = '';
  url.hostname = url.hostname.toLowerCase();

  const normalizedSearch = [...url.searchParams.entries()]
    .filter(([key]) => !TRACKING_PARAMETER.test(key))
    .sort(([leftKey, leftValue], [rightKey, rightValue]) => (
      leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue)
    ));

  url.search = '';
  for (const [key, value] of normalizedSearch) {
    url.searchParams.append(key, value);
  }

  return url.toString();
}

export function normalizeDomain(input: string): string {
  const value = input.includes('://') ? input : `https://${input}`;
  return new URL(value).hostname.toLowerCase();
}

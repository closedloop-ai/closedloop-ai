const RETRYABLE_STATUSES = new Set([408, 429]);

export function isRetryableDatadogStatus(status: number): boolean {
  return RETRYABLE_STATUSES.has(status) || status >= 500;
}

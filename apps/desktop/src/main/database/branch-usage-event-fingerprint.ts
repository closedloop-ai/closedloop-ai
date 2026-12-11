export function branchUsageEventFingerprintSql(alias: string): string {
  return [
    "transport_id",
    "session_id",
    "model",
    "created_at",
    "input_tokens",
    "output_tokens",
    "cache_read_tokens",
    "cache_write_tokens",
    "cache_write_5m_tokens",
    "cache_write_1h_tokens",
    "cost_usd_estimated",
  ]
    .map((column) => `quote(${alias}.${column})`)
    .join(" || '|' || ");
}

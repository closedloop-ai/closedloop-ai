export function codexBurstWindowMs(): number {
  const value = process.env.SYMPHONY_CODEX_BURST_WINDOW_MS;
  return Number(typeof value === "string" && value.length > 0 ? value : "5000");
}

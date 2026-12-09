import { log } from "@repo/observability/log";

export function logMcpEvent(
  event: string,
  details?: Record<string, string | number | boolean | undefined>
): void {
  const payload = details
    ? Object.entries(details)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(" ")
    : "";
  log.info(`[mcp] ${event}${payload ? ` ${payload}` : ""}`);
}

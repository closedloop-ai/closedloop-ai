import { vi } from "vitest";

export function stubLogExporterEnv(): void {
  vi.stubEnv("DD_API_KEY", "test-key");
  vi.stubEnv("DD_LOGS_DISABLED", "");
}

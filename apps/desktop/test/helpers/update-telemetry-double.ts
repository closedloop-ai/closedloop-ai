import { vi } from "vitest";
import type { DesktopUpdateLifecycleReporter } from "../../src/main/update/update-lifecycle-telemetry.js";

export function createUpdateTelemetryDouble() {
  return {
    checked: vi.fn(),
    checkFailed: vi.fn(),
    available: vi.fn(),
    downloadStarted: vi.fn(),
    downloadSucceeded: vi.fn(),
    downloadFailed: vi.fn(),
    installBlocked: vi.fn(),
    installStarted: vi.fn(),
    restartInitiated: vi.fn(),
    onBoot: vi.fn(),
    flushPendingTerminalRecord: vi.fn(),
  } satisfies DesktopUpdateLifecycleReporter;
}

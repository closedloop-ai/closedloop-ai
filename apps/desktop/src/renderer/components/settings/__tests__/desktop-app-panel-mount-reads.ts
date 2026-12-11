import { vi } from "vitest";

export function desktopAppPanelMountReads(): Record<
  string,
  ReturnType<typeof vi.fn>
> {
  return {
    getSettings: vi.fn(async () => ({})),
    getRuntimeStatus: vi.fn(() => new Promise(() => undefined)),
    getCloudConnectionEnabled: vi.fn(async () => true),
    getAgentMonitorHooksEnabled: vi.fn(async () => false),
    getApiKeyStatus: vi.fn(async () => ({ hasApiKey: false, source: "none" })),
    getDataSyncLevel: vi.fn(() => new Promise(() => undefined)),
    getBinaryPaths: vi.fn(async () => ({})),
    detectCliTools: vi.fn(() => new Promise(() => undefined)),
    patchBinaryPaths: vi.fn(async () => undefined),
  };
}

import { screen } from "@testing-library/react";
import { vi } from "vitest";
import type { ApiKeyStatusView } from "../security-tab";
import { desktopAppPanelMountReads } from "./desktop-app-panel-mount-reads";

export type SecurityTabApiMocks = {
  getApiKeyStatus: ReturnType<typeof vi.fn>;
  setApiKey: ReturnType<typeof vi.fn>;
  clearApiKey: ReturnType<typeof vi.fn>;
};

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

export function apiKeyStatusMock(
  status: ApiKeyStatusView | "pending"
): ReturnType<typeof vi.fn> {
  if (status === "pending") {
    return vi.fn(() => new Promise(() => undefined));
  }
  return vi.fn(async () => status);
}

export function installSecurityTabDesktopApi(
  overrides: Partial<SecurityTabApiMocks> = {}
): SecurityTabApiMocks {
  const api: SecurityTabApiMocks = {
    getApiKeyStatus: apiKeyStatusMock({
      hasApiKey: true,
      source: "safeStorage",
    }),
    setApiKey: vi.fn(async () => undefined),
    clearApiKey: vi.fn(async () => undefined),
    ...overrides,
  };
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      ...desktopAppPanelMountReads(),
      ...api,
    },
  });
  return api;
}

export function restoreDesktopApi(): void {
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
    return;
  }
  Reflect.deleteProperty(window, "desktopApi");
}

export async function awaitSecuritySection(): Promise<void> {
  await screen.findByText("Security Settings");
}

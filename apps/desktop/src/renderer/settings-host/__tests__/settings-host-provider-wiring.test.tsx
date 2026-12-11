import {
  SettingsLocalDeviceReason,
  SettingsLocalDeviceStatus,
} from "@repo/api/src/types/settings-host-capabilities";
import { useSettingsHostAdapter } from "@repo/app/shared/settings-host/provider";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { DesktopAppCoreProvider } from "../../shared-agent-sessions/desktop-app-core-provider";

const DEVICE = {
  machineName: "workshop-mini",
  platform: "darwin",
  appVersion: "1.2.3",
  gatewayPort: 41_234,
  gatewayReachable: true,
  computeTargetId: "ct-01",
};

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

function stubDesktopApi(value: Record<string, unknown>): void {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getDesktopAuthState: () =>
        Promise.resolve({
          status: DesktopAuthStatus.Authenticated,
          userId: "user-1",
          organizationId: "org-1",
        }),
      onDesktopAuthStateChanged: () => () => {},
      getSyncConsentRecord: () =>
        Promise.resolve({
          tier: "full",
          organizationId: "org-1",
          bound: true,
        }),
      getRuntimeStatus: () => Promise.resolve({}),
      ...value,
    },
    writable: true,
  });
}

beforeEach(() => {
  stubDesktopApi({
    getSettingsLocalDevice: () => Promise.resolve({ ...DEVICE }),
  });
});

afterEach(() => {
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("DesktopAppCoreProvider settings host port (ISS-8379)", () => {
  it("mounts the desktop adapter, and it reads through the real bridge", async () => {
    const { result } = renderHook(() => useSettingsHostAdapter(), {
      wrapper: DesktopAppCoreProvider,
    });

    await waitFor(() => expect(result.current.host).toBe("desktop"));
    await expect(result.current.readLocalDevice()).resolves.toEqual({
      status: SettingsLocalDeviceStatus.Ready,
      snapshot: DEVICE,
    });
  });

  it("still reports the desktop host when the bridge method is missing", async () => {
    stubDesktopApi({});

    const { result } = renderHook(() => useSettingsHostAdapter(), {
      wrapper: DesktopAppCoreProvider,
    });

    await waitFor(() => expect(result.current.host).toBe("desktop"));
    await expect(result.current.readLocalDevice()).resolves.toEqual({
      status: SettingsLocalDeviceStatus.Unavailable,
      reason: SettingsLocalDeviceReason.BridgeUnavailable,
    });
  });
});

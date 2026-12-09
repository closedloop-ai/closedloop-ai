import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopAppPanel } from "../../../settings-v2/panels/desktop-app-panel";
import { DesktopAuthProvider } from "../../../shared-agent-sessions/desktop-auth-provider";
import { desktopAppPanelMountReads } from "./desktop-app-panel-mount-reads";

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

const IPC_CHANNEL_NAME_RE = /desktop:set-cloud-connection-enabled/;
const IPC_WRAPPER_RE = /invoking remote method/;

type DesktopApiOverrides = Record<string, ReturnType<typeof vi.fn>>;

function installDesktopApi(overrides: DesktopApiOverrides = {}): void {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      ...desktopAppPanelMountReads(),
      setCloudConnectionEnabled: vi.fn(async () => undefined),
      setAgentMonitorHooksEnabled: vi.fn(async () => ({ enabled: true })),
      ...overrides,
    },
  });
}

function renderPanel(): void {
  render(
    <FeatureFlagAdapterProvider adapter={createStaticFeatureFlagAdapter()}>
      <DesktopAuthProvider>
        <DesktopAppPanel />
      </DesktopAuthProvider>
    </FeatureFlagAdapterProvider>
  );
}

afterEach(() => {
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("Settings Desktop App toggle IPC error handling (FEA-2842)", () => {
  it("shows an inline error and keeps Cloud Connection on when the IPC rejects", async () => {
    const setCloudConnectionEnabled = vi
      .fn()
      .mockRejectedValue(new Error("connection IPC failed"));
    installDesktopApi({ setCloudConnectionEnabled });
    renderPanel();

    const toggle = await findEnabledSwitch("Cloud Connection");
    fireEvent.click(toggle);
    expect(setCloudConnectionEnabled).toHaveBeenCalledExactlyOnceWith(false);

    await screen.findByText("connection IPC failed");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });

  it("renders a clean message when the IPC rejection carries Electron's wrapper (FEA-3219)", async () => {
    const setCloudConnectionEnabled = vi
      .fn()
      .mockRejectedValue(
        new Error(
          "Error invoking remote method 'desktop:set-cloud-connection-enabled': Error: connection is disabled"
        )
      );
    installDesktopApi({ setCloudConnectionEnabled });
    renderPanel();

    const toggle = await findEnabledSwitch("Cloud Connection");
    fireEvent.click(toggle);
    expect(setCloudConnectionEnabled).toHaveBeenCalledExactlyOnceWith(false);

    await screen.findByText("connection is disabled");
    expect(screen.queryByText(IPC_CHANNEL_NAME_RE)).toBeNull();
    expect(screen.queryByText(IPC_WRAPPER_RE)).toBeNull();
  });

  it("clears a prior toggle error once the IPC succeeds", async () => {
    const setCloudConnectionEnabled = vi
      .fn()
      .mockRejectedValueOnce(new Error("connection IPC failed"))
      .mockResolvedValueOnce(undefined);
    installDesktopApi({ setCloudConnectionEnabled });
    renderPanel();

    const toggle = await findEnabledSwitch("Cloud Connection");

    fireEvent.click(toggle);
    expect(setCloudConnectionEnabled).toHaveBeenNthCalledWith(1, false);
    await screen.findByText("connection IPC failed");

    fireEvent.click(toggle);
    expect(setCloudConnectionEnabled).toHaveBeenNthCalledWith(2, false);
    await waitFor(() =>
      expect(screen.queryByText("connection IPC failed")).toBeNull()
    );
  });
});

async function findEnabledSwitch(name: string): Promise<HTMLElement> {
  const toggle = await screen.findByRole("switch", { name });
  await waitFor(() =>
    expect((toggle as HTMLButtonElement).disabled).toBe(false)
  );
  return toggle;
}

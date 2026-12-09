import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentMonitorHooksResult } from "../../../../shared/contracts";
import { DesktopAppPanel } from "../../../settings-v2/panels/desktop-app-panel";
import { DesktopAuthProvider } from "../../../shared-agent-sessions/desktop-auth-provider";
import { desktopAppPanelMountReads } from "./desktop-app-panel-mount-reads";

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

afterEach(() => {
  cleanup();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
    return;
  }
  Reflect.deleteProperty(window, "desktopApi");
});

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

type DesktopApiOverrides = Record<string, ReturnType<typeof vi.fn>>;

function installDesktopApi(overrides: DesktopApiOverrides = {}): {
  setCloudConnectionEnabled: ReturnType<typeof vi.fn>;
  setAgentMonitorHooksEnabled: ReturnType<typeof vi.fn>;
} {
  const defaults = {
    ...desktopAppPanelMountReads(),
    setCloudConnectionEnabled: vi.fn(async (enabled: boolean) => ({ enabled })),
    setAgentMonitorHooksEnabled: vi.fn(
      async (enabled: boolean): Promise<AgentMonitorHooksResult> => ({
        ok: true,
        enabled,
      })
    ),
  };
  const api = { ...defaults, ...overrides };
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: api,
  });
  return {
    setCloudConnectionEnabled: api.setCloudConnectionEnabled,
    setAgentMonitorHooksEnabled: api.setAgentMonitorHooksEnabled,
  };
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

describe("Settings Relay / Gateway toggle success paths", () => {
  it("reflects the setter's canonical { enabled } readback over the requested value on a mismatch", async () => {
    const { setCloudConnectionEnabled } = installDesktopApi({
      setCloudConnectionEnabled: vi.fn(async () => ({ enabled: true })),
    });
    renderPanel();

    const toggle = await screen.findByRole("switch", {
      name: "Cloud Connection",
    });
    await waitFor(() =>
      expect((toggle as HTMLButtonElement).disabled).toBe(false)
    );

    fireEvent.click(toggle);

    await waitFor(() =>
      expect(setCloudConnectionEnabled).toHaveBeenCalledWith(false)
    );
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true")
    );
  });

  it("falls back to the requested value when an older build resolves without a readback", async () => {
    const { setCloudConnectionEnabled } = installDesktopApi({
      setCloudConnectionEnabled: vi.fn(async () => undefined),
    });
    renderPanel();

    const toggle = await screen.findByRole("switch", {
      name: "Cloud Connection",
    });
    await waitFor(() =>
      expect((toggle as HTMLButtonElement).disabled).toBe(false)
    );

    fireEvent.click(toggle);

    await waitFor(() =>
      expect(setCloudConnectionEnabled).toHaveBeenCalledWith(false)
    );
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("false")
    );
  });

  it("does not let a late mount getter clobber a value the user just toggled", async () => {
    const connectionRead = deferred<boolean>();
    const { setCloudConnectionEnabled } = installDesktopApi({
      getCloudConnectionEnabled: vi.fn(() => connectionRead.promise),
      setCloudConnectionEnabled: vi.fn(async () => ({ enabled: false })),
    });
    renderPanel();

    const toggle = await screen.findByRole("switch", {
      name: "Cloud Connection",
    });
    expect((toggle as HTMLButtonElement).disabled).toBe(true);

    act(() => connectionRead.resolve(true));
    await waitFor(() =>
      expect((toggle as HTMLButtonElement).disabled).toBe(false)
    );
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(setCloudConnectionEnabled).toHaveBeenCalledWith(false)
    );
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("false")
    );

    act(() => connectionRead.resolve(true));
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("calls setCloudConnectionEnabled(false) and reflects the { enabled } readback when toggled OFF", async () => {
    const { setCloudConnectionEnabled } = installDesktopApi({
      getCloudConnectionEnabled: vi.fn(async () => true),
      setCloudConnectionEnabled: vi.fn(async (enabled: boolean) => ({
        enabled,
      })),
    });
    renderPanel();

    const toggle = await screen.findByRole("switch", {
      name: "Cloud Connection",
    });
    await waitFor(() =>
      expect((toggle as HTMLButtonElement).disabled).toBe(false)
    );
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(toggle);

    await waitFor(() =>
      expect(setCloudConnectionEnabled).toHaveBeenCalledWith(false)
    );
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("false")
    );
    await waitFor(() => expect(screen.getByText("Disabled")).toBeDefined());
  });

  it("calls setAgentMonitorHooksEnabled(true) and reflects the { ok, enabled } result when toggled ON", async () => {
    const { setAgentMonitorHooksEnabled } = installDesktopApi({
      getAgentMonitorHooksEnabled: vi.fn(async () => false),
      setAgentMonitorHooksEnabled: vi.fn(
        async (): Promise<AgentMonitorHooksResult> => ({
          ok: true,
          enabled: true,
        })
      ),
    });
    renderPanel();

    const toggle = await screen.findByRole("switch", {
      name: "Claude Code Session Tracking",
    });
    await waitFor(() =>
      expect((toggle as HTMLButtonElement).disabled).toBe(false)
    );
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(toggle);

    await waitFor(() =>
      expect(setAgentMonitorHooksEnabled).toHaveBeenCalledWith(true)
    );
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true")
    );
  });

  it("keeps the hooks switch OFF when enable resolves { ok: true, enabled: false } (master toggle inert)", async () => {
    const { setAgentMonitorHooksEnabled } = installDesktopApi({
      getAgentMonitorHooksEnabled: vi.fn(async () => false),
      setAgentMonitorHooksEnabled: vi.fn(
        async (): Promise<AgentMonitorHooksResult> => ({
          ok: true,
          enabled: false,
        })
      ),
    });
    renderPanel();

    const toggle = await screen.findByRole("switch", {
      name: "Claude Code Session Tracking",
    });
    await waitFor(() =>
      expect((toggle as HTMLButtonElement).disabled).toBe(false)
    );

    fireEvent.click(toggle);

    await waitFor(() =>
      expect(setAgentMonitorHooksEnabled).toHaveBeenCalledWith(true)
    );
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("false")
    );
  });

  it("surfaces the error and follows result.enabled when enable resolves { ok: false, error }", async () => {
    const { setAgentMonitorHooksEnabled } = installDesktopApi({
      getAgentMonitorHooksEnabled: vi.fn(async () => false),
      setAgentMonitorHooksEnabled: vi.fn(
        async (): Promise<AgentMonitorHooksResult> => ({
          ok: false,
          enabled: false,
          error: "Claude settings file is not writable",
        })
      ),
    });
    renderPanel();

    const toggle = await screen.findByRole("switch", {
      name: "Claude Code Session Tracking",
    });
    await waitFor(() =>
      expect((toggle as HTMLButtonElement).disabled).toBe(false)
    );

    fireEvent.click(toggle);

    await waitFor(() =>
      expect(setAgentMonitorHooksEnabled).toHaveBeenCalledWith(true)
    );
    await waitFor(() =>
      expect(
        screen.getByText("Claude settings file is not writable")
      ).toBeDefined()
    );
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("false")
    );
  });
});

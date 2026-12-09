import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Deferred, deferred } from "../../../../../test/deferred.js";
import { SyncObservabilityTier } from "../../../../shared/contracts";
import { DataSyncTab } from "../data-sync-tab";
import { RelayGatewayTab } from "../relay-gateway-tab";
import { type ApiKeyStatusView, SecurityTab } from "../security-tab";

const READ_FAILURE_RE = /Couldn't read your data sync level/i;
const METADATA_OPTION_RE = /^metadata only$/i;
const FULL_TRANSCRIPTS_OPTION_RE = /^full transcripts$/i;
const RADIOGROUP_NAME_RE = /data & sync level/i;

const LIVE_TARGET = "live-compute-target";
const SUPERSEDED_TARGET = "superseded-compute-target";
const RELAY_SWITCH_NAMES = ["Cloud Connection", "Claude Code Session Tracking"];

const NO_KEY: ApiKeyStatusView = { hasApiKey: false, source: "none" };
const SUPERSEDED_KEY: ApiKeyStatusView = {
  hasApiKey: true,
  source: "safeStorage",
};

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

function deferredGetter<T>(pending: Deferred<T>[]): () => Promise<T> {
  return vi.fn(() => {
    const next = deferred<T>();
    pending.push(next);
    return next.promise;
  });
}

function installDesktopApi(overrides: Record<string, unknown> = {}): void {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getDataSyncLevel: vi.fn(async () => ({ level: DataSyncLevel.Metadata })),
      getSyncConsentRecord: vi.fn(async () => ({
        bound: false,
        organizationId: null,
        tier: SyncObservabilityTier.Metadata,
      })),
      getApiKeyStatus: vi.fn(async () => NO_KEY),
      getSettings: vi.fn(async () => ({})),
      getRuntimeStatus: vi.fn(async () => ({})),
      getCloudConnectionEnabled: vi.fn(async () => false),
      getAgentMonitorHooksEnabled: vi.fn(async () => false),
      ...overrides,
    },
  });
}

async function settle(run: () => void): Promise<void> {
  await act(async () => {
    run();
    await Promise.resolve();
  });
}

function switchNamed(name: string): HTMLElement {
  return screen.getByRole("switch", { name });
}

describe("Settings tabs — mount reads settle only into a live effect", () => {
  it("DataSyncTab keeps the live level when the cleaned-up read resolves later", async () => {
    const pending: Deferred<{ level: DataSyncLevel }>[] = [];
    installDesktopApi({ getDataSyncLevel: deferredGetter(pending) });

    render(<DataSyncTab />, { wrapper: StrictMode });
    await waitFor(() => expect(pending).toHaveLength(2));

    await settle(() => pending[1].resolve({ level: DataSyncLevel.Metadata }));
    await waitFor(() =>
      expect(
        screen.getByRole("radiogroup", { name: RADIOGROUP_NAME_RE })
      ).toBeDefined()
    );
    expect(
      screen
        .getByRole("radio", { name: METADATA_OPTION_RE })
        .getAttribute("aria-checked")
    ).toBe("true");

    await settle(() => pending[0].resolve({ level: DataSyncLevel.Full }));

    expect(
      screen
        .getByRole("radio", { name: METADATA_OPTION_RE })
        .getAttribute("aria-checked")
    ).toBe("true");
    expect(
      screen
        .getByRole("radio", { name: FULL_TRANSCRIPTS_OPTION_RE })
        .getAttribute("aria-checked")
    ).toBe("false");
  });

  it("DataSyncTab does not raise the read-failure alert when the cleaned-up read rejects later", async () => {
    const pending: Deferred<{ level: DataSyncLevel }>[] = [];
    installDesktopApi({ getDataSyncLevel: deferredGetter(pending) });

    render(<DataSyncTab />, { wrapper: StrictMode });
    await waitFor(() => expect(pending).toHaveLength(2));

    await settle(() => pending[1].resolve({ level: DataSyncLevel.Metadata }));
    await waitFor(() =>
      expect(
        screen.getByRole("radiogroup", { name: RADIOGROUP_NAME_RE })
      ).toBeDefined()
    );

    await settle(() => pending[0].reject(new Error("ipc handler unavailable")));

    expect(screen.queryByText(READ_FAILURE_RE)).toBeNull();
    expect(
      screen.getByRole("radiogroup", { name: RADIOGROUP_NAME_RE })
    ).toBeDefined();
  });

  it("SecurityTab keeps the live key label when a cleaned-up read resolves later", async () => {
    const apiKey: Deferred<ApiKeyStatusView>[] = [];
    installDesktopApi({
      getApiKeyStatus: deferredGetter(apiKey),
    });

    render(<SecurityTab onSettingsChange={vi.fn()} settings={{}} />, {
      wrapper: StrictMode,
    });
    expect(apiKey).toHaveLength(2);

    await settle(() => {
      apiKey[1].resolve(NO_KEY);
    });
    await waitFor(() =>
      expect(screen.getByText("Not configured")).toBeDefined()
    );

    await settle(() => {
      apiKey[0].resolve(SUPERSEDED_KEY);
    });

    expect(screen.getByText("Not configured")).toBeDefined();
  });

  it("RelayGatewayTab keeps every live mount value when the cleaned-up reads resolve later", async () => {
    const runtime: Deferred<Record<string, unknown>>[] = [];
    const connection: Deferred<boolean>[] = [];
    const hooks: Deferred<boolean>[] = [];
    installDesktopApi({
      getRuntimeStatus: deferredGetter(runtime),
      getCloudConnectionEnabled: deferredGetter(connection),
      getAgentMonitorHooksEnabled: deferredGetter(hooks),
    });

    render(
      <RelayGatewayTab
        active={false}
        onSettingsChange={vi.fn()}
        settings={{}}
      />,
      { wrapper: StrictMode }
    );
    for (const pending of [runtime, connection, hooks]) {
      expect(pending).toHaveLength(2);
    }

    await settle(() => {
      runtime[1].resolve({ targetId: LIVE_TARGET });
      connection[1].resolve(false);
      hooks[1].resolve(false);
    });
    await waitFor(() =>
      expect(
        (switchNamed("Cloud Connection") as HTMLButtonElement).disabled
      ).toBe(false)
    );
    expect(screen.getByText(LIVE_TARGET)).toBeDefined();
    for (const name of RELAY_SWITCH_NAMES) {
      expect(switchNamed(name).getAttribute("aria-checked")).toBe("false");
    }

    await settle(() => {
      runtime[0].resolve({ targetId: SUPERSEDED_TARGET });
      connection[0].resolve(true);
      hooks[0].resolve(true);
    });

    expect(screen.getByText(LIVE_TARGET)).toBeDefined();
    expect(screen.queryByText(SUPERSEDED_TARGET)).toBeNull();
    for (const name of RELAY_SWITCH_NAMES) {
      expect(switchNamed(name).getAttribute("aria-checked")).toBe("false");
    }
  });

  it("RelayGatewayTab does not enable its switches when only the cleaned-up reads settle", async () => {
    const connection: Deferred<boolean>[] = [];
    const hooks: Deferred<boolean>[] = [];
    installDesktopApi({
      getCloudConnectionEnabled: deferredGetter(connection),
      getAgentMonitorHooksEnabled: deferredGetter(hooks),
    });

    render(
      <RelayGatewayTab
        active={false}
        onSettingsChange={vi.fn()}
        settings={{}}
      />,
      { wrapper: StrictMode }
    );

    await settle(() => {
      connection[0].resolve(true);
      hooks[0].resolve(true);
    });
    for (const name of RELAY_SWITCH_NAMES) {
      expect((switchNamed(name) as HTMLButtonElement).disabled).toBe(true);
    }

    await settle(() => {
      connection[1].resolve(false);
      hooks[1].resolve(false);
    });
    await waitFor(() =>
      expect(
        (switchNamed("Cloud Connection") as HTMLButtonElement).disabled
      ).toBe(false)
    );
  });
});

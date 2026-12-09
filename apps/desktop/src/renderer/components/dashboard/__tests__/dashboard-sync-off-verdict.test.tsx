import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  SettingsLocalDeviceReason,
  type SettingsLocalSyncPolicyProjection,
  settingsLocalSyncPolicyError,
  settingsLocalSyncPolicyReady,
} from "@repo/api/src/types/settings-host-capabilities";
import { getStableUtcDateWindowForRange } from "@repo/app/shared/lib/format-utils";
import { SettingsHostAdapterProvider } from "@repo/app/shared/settings-host/provider";
import {
  type SettingsHostAdapter,
  webSettingsHostAdapter,
} from "@repo/app/shared/settings-host/settings-host-adapter";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOCAL_SESSION_SOURCE_STATUSES,
  type LocalSessionSourceStatus,
} from "../../../../shared/local-session-source-status";
import { useSyncOffHidesLocalSessions } from "../dashboard-sync-off-verdict";

const USER_ID = "user-viewer";
const RANGE = "7d";

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);
const list = vi.fn();
const readPolicy = vi.fn<() => Promise<SettingsLocalSyncPolicyProjection>>();
const dbChangeListeners = new Set<() => void>();
function onDbChanged(callback: () => void) {
  dbChangeListeners.add(callback);
  return () => {
    dbChangeListeners.delete(callback);
  };
}

function desktopAdapter(): SettingsHostAdapter {
  return {
    ...webSettingsHostAdapter,
    localSyncPolicy: { read: readPolicy, write: vi.fn() },
  };
}

function renderVerdict({
  adapter = desktopAdapter(),
  enabled = true,
  userId = USER_ID,
  localStatus = LOCAL_SESSION_SOURCE_STATUSES.ready,
}: {
  adapter?: SettingsHostAdapter;
  enabled?: boolean;
  userId?: string | null;
  localStatus?: LocalSessionSourceStatus;
} = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SettingsHostAdapterProvider adapter={adapter}>
      {children}
    </SettingsHostAdapterProvider>
  );
  return renderHook(
    (status: LocalSessionSourceStatus) =>
      useSyncOffHidesLocalSessions({
        enabled,
        dateRange: RANGE,
        userId,
        localStatus: status,
      }),
    { wrapper, initialProps: localStatus }
  );
}

describe("useSyncOffHidesLocalSessions (ISS-15114)", () => {
  beforeEach(() => {
    list.mockReset();
    readPolicy.mockReset();
    dbChangeListeners.clear();
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { agentSessionsApi: { list }, onDbChanged },
    });
  });

  afterEach(() => {
    if (originalDesktopApi) {
      Object.defineProperty(window, "desktopApi", originalDesktopApi);
    } else {
      Reflect.deleteProperty(window, "desktopApi");
    }
  });

  it("is true for an explicit Off with the viewer's own sessions in the range, counted by user and window", async () => {
    readPolicy.mockResolvedValue(
      settingsLocalSyncPolicyReady(DataSyncLevel.Off)
    );
    list.mockResolvedValue({ items: [], total: 3 });

    const { result } = renderVerdict();

    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe(true));
    const { startDate, endDate } = getStableUtcDateWindowForRange(RANGE);
    expect(list).toHaveBeenCalledWith({
      countOnly: true,
      limit: 1,
      userId: USER_ID,
      startDate,
      endDate,
    });
  });

  it("is false when the viewer has no local session in the range", async () => {
    readPolicy.mockResolvedValue(
      settingsLocalSyncPolicyReady(DataSyncLevel.Off)
    );
    list.mockResolvedValue({ items: [], total: 0 });

    const { result } = renderVerdict();

    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current).toBe(false));
  });

  it("recounts when a local session arrives after a zero count", async () => {
    readPolicy.mockResolvedValue(
      settingsLocalSyncPolicyReady(DataSyncLevel.Off)
    );
    list.mockResolvedValueOnce({ items: [], total: 0 });
    const { result, unmount } = renderVerdict();
    await waitFor(() => expect(result.current).toBe(false));

    list.mockResolvedValueOnce({ items: [], total: 1 });
    act(() => {
      for (const listener of dbChangeListeners) {
        listener();
      }
    });

    await waitFor(() => expect(result.current).toBe(true));
    expect(list).toHaveBeenCalledTimes(2);
    unmount();
    expect(dbChangeListeners.size).toBe(0);
  });

  it("is false when the local count fails", async () => {
    readPolicy.mockResolvedValue(
      settingsLocalSyncPolicyReady(DataSyncLevel.Off)
    );
    list.mockRejectedValue(new Error("ipc down"));

    const { result } = renderVerdict();

    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current).toBe(false));
  });

  it.each([
    [
      "a level other than Off",
      settingsLocalSyncPolicyReady(DataSyncLevel.Full),
    ],
    [
      "an Off nobody recorded",
      settingsLocalSyncPolicyReady(DataSyncLevel.Off, false),
    ],
    [
      "an unreadable policy",
      settingsLocalSyncPolicyError(SettingsLocalDeviceReason.ReadFailed),
    ],
  ])("is false for %s, without counting local sessions", async (_, policy) => {
    readPolicy.mockResolvedValue(policy);

    const { result } = renderVerdict();

    await waitFor(() => expect(readPolicy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current).toBe(false));
    expect(list).not.toHaveBeenCalled();
  });

  it("is false with no signed-in user, without counting local sessions", async () => {
    readPolicy.mockResolvedValue(
      settingsLocalSyncPolicyReady(DataSyncLevel.Off)
    );

    const { result } = renderVerdict({ userId: null });

    await waitFor(() => expect(readPolicy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current).toBe(false));
    expect(list).not.toHaveBeenCalled();
  });

  it("reads nothing and is false when the page does not need the verdict", () => {
    const { result } = renderVerdict({ enabled: false });

    expect(result.current).toBe(false);
    expect(readPolicy).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it("is false on a host with no local sync policy", () => {
    const { result } = renderVerdict({ adapter: webSettingsHostAdapter });

    expect(result.current).toBe(false);
    expect(list).not.toHaveBeenCalled();
  });

  it("re-reads the policy on a route change, so a level changed in Settings is not stale", async () => {
    readPolicy.mockResolvedValueOnce(
      settingsLocalSyncPolicyReady(DataSyncLevel.Off)
    );
    list.mockResolvedValue({ items: [], total: 3 });
    const { result } = renderVerdict();
    await waitFor(() => expect(result.current).toBe(true));

    readPolicy.mockResolvedValueOnce(
      settingsLocalSyncPolicyReady(DataSyncLevel.Full)
    );
    act(() => {
      globalThis.dispatchEvent(new HashChangeEvent("hashchange"));
    });

    await waitFor(() => expect(result.current).toBe(false));
    expect(readPolicy).toHaveBeenCalledTimes(2);
  });

  // The store answers a successful zero before it opens (ISS-6002); counting
  // then settled the verdict on false for the life of the page.
  it("waits for the local store before counting, then counts", async () => {
    readPolicy.mockResolvedValue(
      settingsLocalSyncPolicyReady(DataSyncLevel.Off)
    );
    list.mockResolvedValue({ items: [], total: 3 });

    const { result, rerender } = renderVerdict({
      localStatus: LOCAL_SESSION_SOURCE_STATUSES.starting,
    });

    await waitFor(() => expect(readPolicy).toHaveBeenCalledTimes(1));
    expect(result.current).toBeNull();
    expect(list).not.toHaveBeenCalled();

    rerender(LOCAL_SESSION_SOURCE_STATUSES.ready);

    await waitFor(() => expect(result.current).toBe(true));
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("is false when the local store is unavailable, without counting", async () => {
    readPolicy.mockResolvedValue(
      settingsLocalSyncPolicyReady(DataSyncLevel.Off)
    );

    const { result } = renderVerdict({
      localStatus: LOCAL_SESSION_SOURCE_STATUSES.unavailable,
    });

    await waitFor(() => expect(readPolicy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current).toBe(false));
    expect(list).not.toHaveBeenCalled();
  });
});

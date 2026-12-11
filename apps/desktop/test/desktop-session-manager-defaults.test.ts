import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopSessionManager } from "../src/main/session/desktop-session-manager.js";
import { DesktopSessionStore } from "../src/main/session/desktop-session-store.js";
import { DesktopAuthStatus } from "../src/shared/contracts.js";
import {
  API_ORIGIN,
  createManager,
  createStubClient,
  installTempRoot,
  makeTokens,
  mockSafeStorage,
  popSigner,
  storedRecord,
  T0,
} from "./helpers/desktop-session-manager-fixtures.js";

installTempRoot();

const tempDirs: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("DesktopSessionManager default clock", () => {
  it("judges token expiry against the real clock when no clock is injected", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsm-defaults-"));
    tempDirs.push(dir);
    const store = new DesktopSessionStore({
      cwd: dir,
      name: "dsm-default-clock",
      safeStorage: mockSafeStorage(),
    });
    store.setSession(storedRecord());
    const stub = createStubClient();
    const manager = new DesktopSessionManager({
      store,
      popSigner,
      resolveApiOrigin: () => API_ORIGIN,
      resolveGatewayId: () => "gateway-1",
      client: stub.client,
    });

    await manager.restore();
    expect(stub.calls.refresh).toBe(1);
    expect(await manager.getAccessToken()).toBe("access-1");
    expect(stub.calls.refresh).toBe(1);

    vi.setSystemTime(T0 + 60 * 60 * 1000);
    expect(await manager.getAccessToken()).toBe("access-1");
    expect(stub.calls.refresh).toBe(2);
  });
});

describe("DesktopSessionManager access token edges", () => {
  it("returns null when the refresh behind a stale token fails", async () => {
    const stub = createStubClient();
    let nowMs = T0;
    const { manager, store } = createManager({
      stub,
      now: () => nowMs,
      storeName: "dsm-stale-fail",
    });
    store.setSession(storedRecord());
    await manager.restore();

    nowMs = T0 + 60 * 60 * 1000;
    stub.setRefresh({ ok: false, error: "network", retryable: true });

    expect(await manager.getAccessToken()).toBeNull();
    expect(stub.calls.refresh).toBe(2);
  });

  it("refreshes on every read when the access expiry cannot be parsed", async () => {
    const stub = createStubClient();
    stub.setRefresh({
      ok: true,
      value: makeTokens({ accessTokenExpiresAt: "not-a-date" }),
    });
    const { manager, store } = createManager({
      stub,
      storeName: "dsm-bad-expiry",
    });
    store.setSession(storedRecord());
    await manager.restore();
    expect(stub.calls.refresh).toBe(1);

    expect(await manager.getAccessToken()).toBe("access-1");
    expect(stub.calls.refresh).toBe(2);
  });
});

describe("DesktopSessionManager diagnostics for non-Error throws", () => {
  it("logs a non-Error restore failure verbatim and settles refresh-failed", async () => {
    const logs: string[] = [];
    const { manager, store } = createManager({
      storeName: "dsm-string-throw",
      resolveApiOrigin: () => {
        // biome-ignore lint/style/useThrowOnlyError: pins the non-Error branch of the restore log
        throw "origin unreadable";
      },
      logDiagnostic: (message) => logs.push(message),
    });
    store.setSession(storedRecord());

    await manager.restore();

    expect(logs).toContain(
      "Session restore could not settle: origin unreadable"
    );
    expect(manager.getState().status).toBe(DesktopAuthStatus.RefreshFailed);
    expect(store.hasSession()).toBe(true);
  });

  it("logs a non-Error subscriber throw and still notifies later subscribers", async () => {
    const logs: string[] = [];
    const { manager } = createManager({
      storeName: "dsm-subscriber-throw",
      logDiagnostic: (message) => logs.push(message),
    });
    const seen: string[] = [];
    manager.subscribe(() => {
      // biome-ignore lint/style/useThrowOnlyError: pins the non-Error branch of the subscriber log
      throw "renderer gone";
    });
    manager.subscribe((state) => seen.push(state.status));

    await manager.restore();

    expect(logs).toContain("Auth state subscriber threw: renderer gone");
    expect(seen).toEqual([DesktopAuthStatus.SignedOut]);
  });
});

describe("DesktopSessionManager existing-user prompt without ports", () => {
  it("dismissing the prompt is a no-op that emits nothing", async () => {
    const { manager } = createManager({ storeName: "dsm-no-existing-user" });
    await manager.restore();
    const resolutionBefore = manager.getExistingUserResolution();
    const emitted = vi.fn();
    manager.subscribeExistingUserResolution(emitted);
    emitted.mockClear();

    manager.dismissExistingUserPrompt();

    expect(emitted).not.toHaveBeenCalled();
    expect(manager.getExistingUserResolution()).toEqual(resolutionBefore);
  });
});

describe("DesktopSessionManager release without a sign-in run", () => {
  it("resolves at once and leaves the auth state alone", async () => {
    const { manager } = createManager({ storeName: "dsm-release-idle" });
    await manager.restore();
    const states: string[] = [];
    manager.subscribe((state) => states.push(state.status));

    await expect(manager.releaseSignIn()).resolves.toBeUndefined();

    expect(states).toEqual([]);
    expect(manager.getState().status).toBe(DesktopAuthStatus.SignedOut);
  });
});

import { act, cleanup, render, screen } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../shared/local-session-source-status";
import { DesktopNavigationApp } from "../App";
import {
  createDesktopNavigation,
  type DesktopNavigation,
} from "../navigation/desktop-adapter";
import { DesktopAppCoreProvider } from "../shared-agent-sessions/desktop-app-core-provider";
import { setupReturningInstallStorage } from "./local-storage-fixture";

const detailControls = vi.hoisted(() => ({
  suspendUntil: null as null | Promise<void>,
  mounts: [] as string[],
}));

vi.mock("../components/UpdateBanner", () => ({ UpdateBanner: () => null }));
vi.mock("../components/desktop-session-expired-banner", () => ({
  DesktopSessionExpiredBanner: () => null,
}));
vi.mock("../components/desktop-sync-prompt", () => ({
  DesktopSyncPrompt: () => null,
}));
vi.mock("../components/command-palette/command-palette", () => ({
  CommandPalette: () => null,
}));
vi.mock("../components/layout/Sidebar", () => ({
  Sidebar: () => <div data-testid="sidebar-marker" />,
}));
vi.mock("../components/layout/Topbar", () => ({
  Topbar: () => <div data-testid="topbar-marker" />,
}));
vi.mock("../components/layout/mac-window-controls-underlay", () => ({
  MacWindowControlsUnderlay: () => null,
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: () => false,
  useFeatureFlagEnabledOptional: () => false,
}));

vi.mock("../components/sessions/SessionsView", () => ({
  SessionsView: () => <div data-testid="sessions-list-marker">list</div>,
}));

const settledSuspenders = new WeakSet<Promise<void>>();
vi.mock("../components/sessions/SessionDetailView", () => ({
  SessionDetailView: ({ sessionId }: { sessionId: string }) => {
    const pending = detailControls.suspendUntil;
    if (pending && !settledSuspenders.has(pending)) {
      throw pending.then(() => {
        settledSuspenders.add(pending);
      });
    }
    const sessionIdRef = useRef(sessionId);
    sessionIdRef.current = sessionId;
    useEffect(() => {
      detailControls.mounts.push(sessionIdRef.current);
    }, []);
    return <div data-testid="session-detail-marker">detail:{sessionId}</div>;
  },
}));

const activeNavigations = new Set<DesktopNavigation>();
let desktopApiDescriptor: PropertyDescriptor | undefined;
let matchMediaDescriptor: PropertyDescriptor | undefined;
let resizeObserverDescriptor: PropertyDescriptor | undefined;

function installStubs() {
  matchMediaDescriptor = Object.getOwnPropertyDescriptor(window, "matchMedia");
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: "",
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  });
  resizeObserverDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "ResizeObserver"
  );
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: class {
      disconnect = vi.fn();
      observe = vi.fn();
      unobserve = vi.fn();
    },
  });
  desktopApiDescriptor = Object.getOwnPropertyDescriptor(window, "desktopApi");
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getAgentMonitorUrl: vi.fn(() =>
        Promise.resolve({
          localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
          ready: true,
        })
      ),
      getRuntimeStatus: vi.fn(() => new Promise(() => undefined)),
      notifyRendererReady: vi.fn(),
      onDbChanged: vi.fn(() => () => undefined),
    },
  });
}

function restoreStub(descriptor: PropertyDescriptor | undefined, key: string) {
  if (descriptor) {
    Object.defineProperty(window, key, descriptor);
  } else {
    Reflect.deleteProperty(window, key);
  }
}

function renderShell(initialHash: string) {
  window.location.hash = initialHash;
  const navigation = createDesktopNavigation();
  activeNavigations.add(navigation);
  return {
    navigation,
    ...render(
      <DesktopAppCoreProvider>
        <DesktopNavigationApp navigation={navigation} />
      </DesktopAppCoreProvider>
    ),
  };
}

async function navigateHash(hash: string): Promise<void> {
  await act(async () => {
    window.location.hash = hash;
    window.dispatchEvent(new Event("hashchange"));
    await Promise.resolve();
  });
}

describe("App shell live-id route switch (ISS-4772)", () => {
  setupReturningInstallStorage();

  beforeEach(() => {
    detailControls.suspendUntil = null;
    installStubs();
  });

  afterEach(() => {
    for (const navigation of activeNavigations) {
      navigation.dispose();
    }
    activeNavigations.clear();
    cleanup();
    window.location.hash = "";
    restoreStub(desktopApiDescriptor, "desktopApi");
    if (matchMediaDescriptor) {
      Object.defineProperty(window, "matchMedia", matchMediaDescriptor);
    } else {
      Reflect.deleteProperty(window, "matchMedia");
    }
    if (resizeObserverDescriptor) {
      Object.defineProperty(
        globalThis,
        "ResizeObserver",
        resizeObserverDescriptor
      );
    } else {
      Reflect.deleteProperty(globalThis, "ResizeObserver");
    }
    desktopApiDescriptor = undefined;
    matchMediaDescriptor = undefined;
    resizeObserverDescriptor = undefined;
  });

  it("REMOUNTS the detail view on a detail A -> B switch, rather than reusing the instance", async () => {
    detailControls.mounts.length = 0;

    renderShell("#/sessions/s-a");
    await act(async () => {
      await Promise.resolve();
    });
    expect(detailControls.mounts).toEqual(["s-a"]);

    await navigateHash("#/sessions/s-b");

    expect(detailControls.mounts).toEqual(["s-a", "s-b"]);
    expect(screen.getByTestId("session-detail-marker").textContent).toContain(
      "detail:s-b"
    );
  });

  it("swaps the list for the detail view within one flush when the route changes", async () => {
    renderShell("#/sessions");
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId("sessions-list-marker")).toBeTruthy();
    expect(screen.queryByTestId("session-detail-marker")).toBeNull();

    await navigateHash("#/sessions/s-1");

    const detail = screen.getByTestId("session-detail-marker");
    expect(detail.textContent).toContain("detail:s-1");
    expect(screen.queryByTestId("sessions-list-marker")).toBeNull();
  });

  it("switches off the list even when the detail child is a slow-resolving lazy chunk", async () => {
    let resolveChunk: () => void = () => undefined;
    const chunkReady = new Promise<void>((resolve) => {
      resolveChunk = resolve;
    });
    detailControls.suspendUntil = chunkReady;

    renderShell("#/sessions");
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId("sessions-list-marker")).toBeTruthy();

    await navigateHash("#/sessions/s-slow");
    expect(screen.queryByTestId("session-detail-marker")).toBeNull();

    await act(async () => {
      resolveChunk();
      await chunkReady;
      await Promise.resolve();
    });
    expect(screen.getByTestId("session-detail-marker").textContent).toContain(
      "detail:s-slow"
    );
    expect(screen.queryByTestId("sessions-list-marker")).toBeNull();
  });
});

import { useUndoStackOptional } from "@repo/app/undo/hooks/use-undo-stack";
import type { QueryClient } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopNavigationApp } from "../App";
import {
  createDesktopNavigation,
  type DesktopNavigation,
} from "../navigation/desktop-adapter";
import { DesktopAppCoreProvider } from "../shared-agent-sessions/desktop-app-core-provider";
import { useDesktopBranchesConsumption } from "../shared-branches/desktop-branches-consumption";
import { setupReturningInstallStorage } from "./local-storage-fixture";

vi.mock("@repo/app/undo/components/undo-keybinding-layer", () => ({
  UndoKeybindingLayer: ({
    extraQueryClients,
  }: {
    extraQueryClients?: readonly QueryClient[];
  }) => {
    const stack = useUndoStackOptional();
    const branchesQueryClient = useDesktopBranchesConsumption().queryClient;
    return (
      <div
        data-converges-branches-cache={String(
          branchesQueryClient !== null &&
            extraQueryClients?.includes(branchesQueryClient) === true
        )}
        data-has-stack={String(Boolean(stack))}
        data-testid="undo-layer-marker"
      />
    );
  },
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
      getAgentMonitorUrl: vi.fn(() => new Promise(() => undefined)),
      getRuntimeStatus: vi.fn(() => new Promise(() => undefined)),
      notifyRendererReady: vi.fn(),
      onDbChanged: vi.fn(() => () => undefined),
    },
  });
}

function restoreDescriptor(
  descriptor: PropertyDescriptor | undefined,
  host: object,
  key: string
) {
  if (descriptor) {
    Object.defineProperty(host, key, descriptor);
    return;
  }
  Reflect.deleteProperty(host, key);
}

describe("the desktop renderer mounts the undo keybinding layer (ISS-9092)", () => {
  setupReturningInstallStorage();

  beforeEach(() => {
    installStubs();
  });

  afterEach(() => {
    for (const navigation of activeNavigations) {
      navigation.dispose();
    }
    activeNavigations.clear();
    cleanup();
    window.location.hash = "";
    restoreDescriptor(desktopApiDescriptor, window, "desktopApi");
    restoreDescriptor(matchMediaDescriptor, window, "matchMedia");
    restoreDescriptor(resizeObserverDescriptor, globalThis, "ResizeObserver");
    desktopApiDescriptor = undefined;
    matchMediaDescriptor = undefined;
    resizeObserverDescriptor = undefined;
  });

  it("renders the layer inside a real undo stack provider", () => {
    const navigation = createDesktopNavigation();
    activeNavigations.add(navigation);

    render(
      <DesktopAppCoreProvider>
        <DesktopNavigationApp navigation={navigation} />
      </DesktopAppCoreProvider>
    );

    const marker = screen.getByTestId("undo-layer-marker");
    expect(marker).not.toBeNull();
    expect(marker.getAttribute("data-has-stack")).toBe("true");
  });

  it("hands the layer the desktop branches cache so an undo converges it (ISS-10254)", () => {
    const navigation = createDesktopNavigation();
    activeNavigations.add(navigation);

    render(
      <DesktopAppCoreProvider>
        <DesktopNavigationApp navigation={navigation} />
      </DesktopAppCoreProvider>
    );

    expect(
      screen
        .getByTestId("undo-layer-marker")
        .getAttribute("data-converges-branches-cache")
    ).toBe("true");
  });
});

import type { AgentSessionListResponse } from "@repo/api/src/types/agent-session";
import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import { ReadInitiator } from "@repo/api/src/types/read-initiator";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { type Deferred, deferred } from "../../../test/deferred.js";
import { DESKTOP_LABS_NAV_FEATURE_FLAG_KEY } from "../../shared/feature-flags-labs-detail";
import { DesktopNavigationApp } from "../App";
import type * as BoundedViewModule from "../components/insights/desktop-insights-bounded-view";
import {
  createDesktopNavigation,
  type DesktopNavigation,
} from "../navigation/desktop-adapter";
import { DesktopAppCoreProvider } from "../shared-agent-sessions/desktop-app-core-provider";
import { setupReturningInstallStorage } from "./local-storage-fixture";

const boundedViewModule = vi.hoisted(() => ({ loadCount: 0 }));

vi.mock(
  "../components/insights/desktop-insights-bounded-view",
  async (importOriginal) => {
    boundedViewModule.loadCount += 1;
    return await importOriginal<typeof BoundedViewModule>();
  }
);

vi.mock("../components/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));

const activeNavigations = new Set<DesktopNavigation>();

describe("Insights route initial navigation", () => {
  setupReturningInstallStorage();

  beforeAll(() => {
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
  });

  beforeEach(() => {
    installDesktopApi(deferred<AgentSessionListResponse>());
  });

  afterEach(() => {
    for (const navigation of activeNavigations) {
      navigation.dispose();
    }
    activeNavigations.clear();
    cleanup();
    window.location.hash = "";
  });

  it("defers the bounded-view chunk and its session IPC until Load insights", async () => {
    const listDeferred = deferred<AgentSessionListResponse>();
    installDesktopApi(listDeferred);
    await renderDesktopApp("#/insights");

    expect(
      await screen.findByRole("heading", { name: "Insights" })
    ).toBeDefined();
    expect(
      await screen.findByText("Local session history", undefined, {
        timeout: 5000,
      })
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Load insights" })).toBeDefined();
    expect(boundedViewModule.loadCount).toBe(0);
    expect(window.desktopApi.agentSessionsApi.list).not.toHaveBeenCalled();
    expect(window.desktopApi.agentSessionsApi.usage).not.toHaveBeenCalled();
    expect(window.desktopApi.agentSessionsApi.analytics).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Load insights" }));

    await vi.waitFor(
      () =>
        expect(window.desktopApi.agentSessionsApi.list).toHaveBeenCalledWith({
          readInitiator: ReadInitiator.User,
          limit: 25,
          offset: 0,
        }),
      { timeout: 5000 }
    );

    expect(await screen.findByText("Loading recent sessions...")).toBeDefined();
    expect(window.desktopApi.agentSessionsApi.usage).not.toHaveBeenCalled();
    expect(window.desktopApi.agentSessionsApi.analytics).not.toHaveBeenCalled();
    expect(boundedViewModule.loadCount).toBe(1);

    listDeferred.resolve({ items: [], total: 0, viewerScope: "self" });
    expect(await screen.findByText("No synced sessions found.")).toBeDefined();
  }, 15_000);
});

function renderDesktopApp(initialHash: string) {
  window.location.hash = initialHash;
  const navigation = createDesktopNavigation();
  activeNavigations.add(navigation);
  return render(
    <DesktopAppCoreProvider>
      <DesktopNavigationApp navigation={navigation} />
    </DesktopAppCoreProvider>
  );
}

function installDesktopApi(listDeferred: Deferred<AgentSessionListResponse>) {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      agentSessionsApi: {
        analytics: vi.fn(),
        detail: vi.fn(),
        list: vi.fn(() => listDeferred.promise),
        usage: vi.fn(),
      },
      db: {
        getSubAgents: vi.fn(),
        getTools: vi.fn(),
        getWorkflowData: vi.fn(),
      },
      getRuntimeStatus: vi.fn(() => new Promise(() => {})),
      notifyRendererReady: vi.fn(),
      getE2eSeededFeatureFlags: vi.fn(() =>
        Promise.resolve({
          userId: ASSIGNMENT_SUBJECT,
          resolved: true,
          flags: {
            [DESKTOP_LABS_NAV_FEATURE_FLAG_KEY]: true,
          },
        } satisfies DesktopFeatureFlagAssignment)
      ),
    },
  });
}

const ASSIGNMENT_SUBJECT = "e2e-harness";

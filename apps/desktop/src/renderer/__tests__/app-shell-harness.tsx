import type { AgentSessionsPageData } from "@repo/api/src/types/agent-session";
import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import {
  cleanup,
  configure,
  type RenderResult,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, type Mock, vi } from "vitest";
import {
  DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY,
  DESKTOP_SESSION_DETAIL_READ_SOURCE_FEATURE_FLAG_KEY,
} from "../../shared/feature-flags";
import {
  DESKTOP_LABS_NAV_FEATURE_FLAG_KEY,
  DESKTOP_SUBSCRIPTION_SESSION_LIMITS_FEATURE_FLAG_KEY,
} from "../../shared/feature-flags-labs-detail";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../shared/local-session-source-status";
import type { SessionLimitsSnapshot } from "../../shared/session-limits-channel";
import { DesktopNavigationApp } from "../App";
import { dashboardOnboardedStorageKey } from "../components/dashboard/dashboard-storage-keys";
import {
  createDesktopNavigation,
  type DesktopNavigation,
} from "../navigation/desktop-adapter";
import { DesktopAppCoreProvider } from "../shared-agent-sessions/desktop-app-core-provider";
import {
  agentSessionAnalytics,
  agentSessionDetail,
  agentSessionListItem,
  agentSessionUsage,
  filterSessionsList,
  type ShellSessionsListRequest,
} from "./app-shell-session-fixtures";
import { deferredDomDumpElementError } from "./deferred-dom-dump-element-error";
import {
  type LocalSessionsListPortStub,
  localSessionsListChannels,
} from "./local-sessions-list-channels";
import { installLocalStorage } from "./local-storage-fixture";

const activeNavigations = new Set<DesktopNavigation>();

export const DESKTOP_SIDEBAR_OPEN_STORAGE_KEY =
  "closedloop.desktop.sidebar.open";
export const DASHBOARD_NAV_LINK_RE = /Dashboard/;

let restoreLocalStorage: (() => void) | undefined;
let restoreResizeObserver: (() => void) | undefined;

export const ASYNC_SETTLE_TIMEOUT_MS = 15_000;
export const TEST_TIMEOUT_MS = 30_000;

export function setupAppShellSuite(): void {
  vi.setConfig({ hookTimeout: TEST_TIMEOUT_MS, testTimeout: TEST_TIMEOUT_MS });
  configure({
    asyncUtilTimeout: ASYNC_SETTLE_TIMEOUT_MS,
    getElementError: deferredDomDumpElementError,
  });

  beforeAll(() => {
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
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
    restoreResizeObserver = installResizeObserver();
    restoreLocalStorage = installLocalStorage();
    window.localStorage.setItem(dashboardOnboardedStorageKey, "1");
    installDesktopApi();
  });

  afterEach(() => {
    try {
      for (const navigation of activeNavigations) {
        navigation.dispose();
      }
      activeNavigations.clear();
      cleanup();
      window.localStorage.clear();
      window.location.hash = "";
    } finally {
      restoreResizeObserver?.();
      restoreResizeObserver = undefined;
      restoreLocalStorage?.();
      restoreLocalStorage = undefined;
    }
  });
}

export function findSharedRouteHeading(name: string) {
  return screen.findByRole("heading", { name });
}

export function getDesktopSessionDetailScrollElements() {
  const workspace = document.querySelector(".sd3");
  const traceScroller = document.querySelector(".sd3-scroll");
  const detailShell = workspace?.parentElement;
  const contentViewport = detailShell?.parentElement;
  return { contentViewport, detailShell, traceScroller, workspace };
}

export function findTopbarCurrentPage(name: string) {
  return within(
    screen.getByRole("navigation", { name: "breadcrumb" })
  ).findByText(name, { selector: '[aria-current="page"]' });
}

export function renderDesktopApp(
  initialHash: string
): RenderResult & { navigation: DesktopNavigation } {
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

function installResizeObserver(): () => void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "ResizeObserver"
  );
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: class ResizeObserver {
      disconnect = vi.fn();
      observe = vi.fn();
      unobserve = vi.fn();
    },
  });

  return () => {
    if (originalDescriptor === undefined) {
      Reflect.deleteProperty(globalThis, "ResizeObserver");
      return;
    }
    Object.defineProperty(globalThis, "ResizeObserver", originalDescriptor);
  };
}

export function installDesktopApi({
  labsNav = true,
  agentsNav = true,
  flagsGate,
  sessionDetailReadSource = false,
  subscriptionSessionLimits = false,
  assignmentFlags,
  getSessionLimits,
}: {
  labsNav?: boolean;
  agentsNav?: boolean;
  flagsGate?: Promise<void>;
  sessionDetailReadSource?: boolean;
  subscriptionSessionLimits?: boolean;
  assignmentFlags?: Record<string, boolean>;
  getSessionLimits?: () => Promise<SessionLimitsSnapshot | null>;
} = {}): { notifyRendererReady: Mock<() => void> } {
  const notifyRendererReady = vi.fn();
  const items = [
    agentSessionListItem({
      id: "s-active",
      name: "Shell Active Session",
      status: "active",
    }),
    agentSessionListItem({
      id: "s-completed",
      name: "Shell Completed Session",
      status: "completed",
    }),
    agentSessionListItem({
      id: "s-failed",
      name: "Shell Failed Session",
      status: "failed",
    }),
    agentSessionListItem({
      id: "s-pending",
      name: "Shell Pending Session",
      status: "active",
    }),
    agentSessionListItem({
      id: "s-blocked",
      name: "Shell Blocked Session",
      status: "failed",
    }),
    agentSessionListItem({
      id: "s-abandoned",
      name: "Shell Abandoned Session",
      status: "abandoned",
    }),
    ...Array.from({ length: 19 }, (_, index) =>
      agentSessionListItem({
        id: `s-filler-${index + 1}`,
        name: `Shell Filler Session ${index + 1}`,
        status: "completed",
      })
    ),
    agentSessionListItem({
      id: "s-page-two",
      name: "Shell Page Two Session",
      status: "completed",
    }),
  ];

  const list = vi.fn((request: ShellSessionsListRequest = {}) =>
    Promise.resolve(filterSessionsList(items, request))
  );
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      agentSessionsApi: {
        analytics: vi.fn(() => Promise.resolve(agentSessionAnalytics())),
        detail: vi.fn((id: string) => {
          const item = items.find((session) => session.id === id);
          return Promise.resolve(item ? agentSessionDetail(item) : null);
        }),
        list,
        ...localSessionsListChannels(list),
        pageData: vi.fn((request: ShellSessionsListRequest = {}) =>
          Promise.resolve({
            list: filterSessionsList(items, request),
            usage: agentSessionUsage(filterSessionsList(items, request).total),
          } satisfies AgentSessionsPageData)
        ),
        usage: vi.fn(() => Promise.resolve(agentSessionUsage(items.length))),
      } satisfies LocalSessionsListPortStub,
      db: {
        getDiagnostics: vi.fn(),
        getSubAgents: vi.fn(),
        getTools: vi.fn(),
        getWorkflowData: vi.fn(),
        listAgentComponents: vi.fn(async () => ({ items: [], total: 0 })),
        getAgentComponentDetail: vi.fn(async () => null),
      },
      getRuntimeStatus: vi.fn(() => new Promise(() => {})),
      getAgentMonitorUrl: vi.fn(() =>
        Promise.resolve({
          localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
          planExtractionEnabled: true,
          ready: true,
          url: "http://127.0.0.1:0",
        })
      ),
      getE2eSeededFeatureFlags: vi.fn(async () => {
        await flagsGate;
        return {
          userId: E2E_HARNESS_ASSIGNMENT_SUBJECT,
          resolved: true,
          flags: {
            [DESKTOP_LABS_NAV_FEATURE_FLAG_KEY]: labsNav,
            [DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY]: agentsNav,
            [DESKTOP_SUBSCRIPTION_SESSION_LIMITS_FEATURE_FLAG_KEY]:
              subscriptionSessionLimits,
            [DESKTOP_SESSION_DETAIL_READ_SOURCE_FEATURE_FLAG_KEY]:
              sessionDetailReadSource,
            ...assignmentFlags,
          },
        } satisfies DesktopFeatureFlagAssignment;
      }),
      ...(getSessionLimits ? { getSessionLimits } : {}),
      onDbChanged: vi.fn(() => () => undefined),
      notifyRendererReady,
    },
  });
  return { notifyRendererReady };
}

const E2E_HARNESS_ASSIGNMENT_SUBJECT = "e2e-harness";

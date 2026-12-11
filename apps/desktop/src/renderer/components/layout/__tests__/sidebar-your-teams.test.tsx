import { SidebarProvider } from "@closedloop-ai/design-system/components/ui/sidebar";
import { YOUR_TEAMS_NAV_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { NavId } from "../../../navigation/route-table";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import {
  DASHBOARD_FLAG_SET,
  dashboardOnboardedStorageKey,
} from "../../dashboard/dashboard-storage-keys";
import { Sidebar } from "../Sidebar";

const enabledFlags = vi.hoisted(() => new Set<string>());

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) => enabledFlags.has(key),
  useFeatureFlagEnabledOptional: (key: string) => enabledFlags.has(key),
}));

vi.mock("../../teams/desktop-sidebar-teams", () => ({
  DesktopSidebarTeams: () => <div data-testid="sidebar-teams" />,
}));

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
  enabledFlags.clear();
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {},
  });
  window.localStorage.clear();
  window.localStorage.setItem(dashboardOnboardedStorageKey, DASHBOARD_FLAG_SET);
});

afterEach(() => {
  cleanup();
});

describe("ISS-13149 — Your Teams outside Labs on the legacy desktop sidebar", () => {
  it("renders once, outside Labs, with its key on", () => {
    enabledFlags.add(YOUR_TEAMS_NAV_FEATURE_FLAG_KEY);

    renderSidebar();

    expect(screen.getAllByTestId("sidebar-teams")).toHaveLength(1);
    expect(within(expandLabs()).queryByTestId("sidebar-teams")).toBeNull();
  });

  it("renders nowhere with its key off, while Labs still renders", () => {
    renderSidebar();

    expect(expandLabs()).toBeTruthy();
    expect(screen.queryByTestId("sidebar-teams")).toBeNull();
  });

  it("renders with its key on and every Labs item hidden", () => {
    enabledFlags.add(YOUR_TEAMS_NAV_FEATURE_FLAG_KEY);

    renderSidebar(Object.values(NavId));

    expect(screen.queryByRole("button", { name: "Labs" })).toBeNull();
    expect(screen.getByTestId("sidebar-teams")).toBeTruthy();
  });
});

function renderSidebar(hiddenNavIds?: NavId[]) {
  const memoryNav = createMemoryNavigation({ initialPath: "/sessions" });
  return render(
    <DesktopAppCoreProvider>
      <NavigationProvider adapter={memoryNav.adapter}>
        <SidebarProvider>
          <Sidebar activeNav={NavId.Sessions} hiddenNavIds={hiddenNavIds} />
        </SidebarProvider>
      </NavigationProvider>
    </DesktopAppCoreProvider>
  );
}

function expandLabs(): HTMLElement {
  const labsToggle = screen.getByRole("button", { name: "Labs" });
  if (labsToggle.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(labsToggle);
  }
  const controlledId = labsToggle.getAttribute("aria-controls");
  const body = controlledId ? document.getElementById(controlledId) : null;
  if (!body) {
    throw new Error("Labs section did not expand");
  }
  return body;
}

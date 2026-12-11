import { SidebarProvider } from "@closedloop-ai/design-system/components/ui/sidebar";
import { SIDEBAR_SEARCH_FIRST_FLAG_KEY } from "@repo/api/src/types/sidebar-search-first-flag";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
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
import {
  NAV_SECTION_LABELS,
  NavSection,
  navItemsForSection,
  navSectionFor,
} from "../../../navigation/nav-config";
import { NavId } from "../../../navigation/route-table";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import {
  DASHBOARD_FLAG_SET,
  dashboardOnboardedStorageKey,
} from "../../dashboard/dashboard-storage-keys";
import { Sidebar } from "../Sidebar";

const SEARCH_TEXTBOX_NAME = "Search";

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

function renderSidebar(searchFirst?: boolean) {
  const memoryNav = createMemoryNavigation({ initialPath: "/sessions" });
  return render(
    <DesktopAppCoreProvider>
      <NavigationProvider adapter={memoryNav.adapter}>
        <SidebarProvider>
          <FeatureFlagAdapterProvider
            adapter={{
              useFeatureFlagEnabled: (key) =>
                key === SIDEBAR_SEARCH_FIRST_FLAG_KEY && searchFirst === true,
            }}
          >
            <Sidebar activeNav={NavId.Sessions} />
          </FeatureFlagAdapterProvider>
        </SidebarProvider>
      </NavigationProvider>
    </DesktopAppCoreProvider>
  );
}

describe("ISS-8759 desktop mirror — Gateway folds into Labs", () => {
  it("leaves the focus pages and the account section where they are", () => {
    const mainIds = navItemsForSection(NavSection.Main).map((e) => e.id);
    expect(mainIds).toContain(NavId.Dashboard);
    expect(navSectionFor(NavId.Sessions)).toBe(NavSection.Artifacts);
    expect(navSectionFor(NavId.Branches)).toBe(NavSection.Artifacts);
    expect(navSectionFor(NavId.Settings)).toBe(NavSection.Account);
  });

  it("retires the Gateway section rather than leaving a dead member", () => {
    const sections: string[] = Object.values(NavSection);
    expect(sections).not.toContain("gateway");
    expect(Object.keys(NAV_SECTION_LABELS)).not.toContain("gateway");
  });

  it("renders no Gateway section header in the sidebar", () => {
    renderSidebar();
    expect(screen.queryByRole("button", { name: "Gateway" })).toBeNull();
  });
});

describe("ISS-8759 desktop mirror — Search inside Labs", () => {
  it("shows no Search control on first load, because Labs ships closed", () => {
    renderSidebar();

    expect(
      screen.getByRole("button", { name: "Labs" }).getAttribute("aria-expanded")
    ).toBe("false");
    expect(
      screen.queryByRole("textbox", { name: SEARCH_TEXTBOX_NAME })
    ).toBeNull();
  });

  it("renders the Search control inside the Labs section body once expanded", () => {
    renderSidebar();
    const labsRegion = expandLabs();
    const searchBox = screen.getByRole("textbox", {
      name: SEARCH_TEXTBOX_NAME,
    });
    expect(labsRegion.contains(searchBox)).toBe(true);
  });

  it("hides Search again when the Labs section is re-collapsed", () => {
    renderSidebar();
    const labsToggle = screen.getByRole("button", { name: "Labs" });
    expandLabs();
    expect(
      screen.getByRole("textbox", { name: SEARCH_TEXTBOX_NAME })
    ).toBeTruthy();

    fireEvent.click(labsToggle);

    expect(labsToggle.getAttribute("aria-expanded")).toBe("false");
    expect(
      screen.queryByRole("textbox", { name: SEARCH_TEXTBOX_NAME })
    ).toBeNull();
  });
});

describe("ISS-15209 — Search first on Desktop", () => {
  it("AC-3 / AC-4: uses the independent cross-surface assignment key", () => {
    expect(SIDEBAR_SEARCH_FIRST_FLAG_KEY).toBe("sidebar-search-first");
  });

  it("AC-1 / AC-3 / AC-5: renders one Search before Dashboard independently of Labs", () => {
    renderSidebar(true);

    const search = screen.getByRole("textbox", { name: SEARCH_TEXTBOX_NAME });
    const dashboard = screen.getByRole("link", { name: "Dashboard" });
    expect(search.compareDocumentPosition(dashboard)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(
      screen.getAllByRole("textbox", { name: SEARCH_TEXTBOX_NAME })
    ).toHaveLength(1);
    const scroller = dashboard.closest('[data-sidebar="content"]');
    expect(scroller).not.toBeNull();
    expect(scroller?.contains(search)).toBe(false);

    const labsBody = expandLabs();
    expect(labsBody.contains(search)).toBe(false);
    expect(
      screen.getAllByRole("textbox", { name: SEARCH_TEXTBOX_NAME })
    ).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Labs" }));
    expect(screen.getByRole("textbox", { name: SEARCH_TEXTBOX_NAME })).toBe(
      search
    );
  });

  it.each([false, undefined])(
    "AC-2 / AC-5: assignment %s retains the existing Labs placement",
    (searchFirst) => {
      renderSidebar(searchFirst);

      expect(screen.getByRole("link", { name: "Dashboard" })).toBeTruthy();
      expect(
        screen.queryByRole("textbox", { name: SEARCH_TEXTBOX_NAME })
      ).toBeNull();

      const labsBody = expandLabs();
      const search = screen.getByRole("textbox", { name: SEARCH_TEXTBOX_NAME });
      expect(labsBody.contains(search)).toBe(true);
      expect(
        screen.getAllByRole("textbox", { name: SEARCH_TEXTBOX_NAME })
      ).toHaveLength(1);
    }
  );
});

function expandLabs(): HTMLElement {
  const labsToggle = screen.getByRole("button", { name: "Labs" });
  if (labsToggle.getAttribute("aria-expanded") !== "true") {
    fireEvent.click(labsToggle);
  }
  if (labsToggle.getAttribute("aria-expanded") !== "true") {
    throw new Error("Labs section did not expand");
  }
  return labsSectionBody();
}

function labsSectionBody(): HTMLElement {
  const labsToggle = screen.getByRole("button", { name: "Labs" });
  const controlledId = labsToggle.getAttribute("aria-controls");
  if (!controlledId) {
    throw new Error("Labs toggle is missing aria-controls");
  }
  const body = document.getElementById(controlledId);
  if (!body) {
    throw new Error(`No element with id ${controlledId}`);
  }
  return body;
}

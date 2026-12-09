import { SidebarProvider } from "@closedloop-ai/design-system/components/ui/sidebar";
import { BranchBackLabel } from "@repo/app/branches/lib/branch-back-href";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, render, screen, within } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { buildBreadcrumbs } from "../../../navigation/breadcrumb-model";
import {
  NAV_SECTION_LABELS,
  NavSection,
  navItemsForSection,
  navSectionFor,
  pageTitleForNav,
} from "../../../navigation/nav-config";
import { hrefForNavId, NavId } from "../../../navigation/route-table";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import {
  DASHBOARD_FLAG_SET,
  dashboardOnboardedStorageKey,
} from "../../dashboard/dashboard-storage-keys";
import { Sidebar } from "../Sidebar";

const ARTIFACTS_NAV_IDS = [
  NavId.Documents,
  NavId.Issues,
  NavId.Sessions,
  NavId.Branches,
  NavId.Agents,
] as const;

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

function renderSidebar() {
  const memoryNav = createMemoryNavigation({ initialPath: "/sessions" });
  return render(
    <DesktopAppCoreProvider>
      <NavigationProvider adapter={memoryNav.adapter}>
        <SidebarProvider>
          <Sidebar activeNav={NavId.Sessions} />
        </SidebarProvider>
      </NavigationProvider>
    </DesktopAppCoreProvider>
  );
}

describe("desktop Artifacts nav section — nav model", () => {
  it("displays Documents, Issues, Sessions, Branches and Agents under Artifacts in order", () => {
    const artifactIds = navItemsForSection(NavSection.Artifacts).map(
      (entry) => entry.id
    );

    expect(artifactIds).toEqual([...ARTIFACTS_NAV_IDS]);
    for (const navId of ARTIFACTS_NAV_IDS) {
      expect(navSectionFor(navId)).toBe(NavSection.Artifacts);
    }
  });

  it("leaves Dashboard and Inbox as the top-level group and Settings in the account menu", () => {
    expect(
      navItemsForSection(NavSection.Main).map((entry) => entry.id)
    ).toEqual([NavId.Dashboard, NavId.Inbox]);
    expect(navSectionFor(NavId.Settings)).toBe(NavSection.Account);
  });

  it("labels the restored section, since an unlabeled group is the defect", () => {
    expect(NAV_SECTION_LABELS[NavSection.Artifacts]).toBe("Artifacts");
  });
});

describe("desktop Artifacts nav section — sidebar render", () => {
  it("renders the Artifacts group label as an expanded disclosure", () => {
    renderSidebar();

    const artifactsToggle = screen.getByRole("button", { name: "Artifacts" });
    expect(artifactsToggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("renders Sessions and Branches as rows of the Artifacts section", () => {
    renderSidebar();
    const artifactsRegion = artifactsSectionBody();

    for (const label of ["Sessions", "Branches"]) {
      expect(
        within(artifactsRegion).getByRole("link", { name: label })
      ).toBeTruthy();
    }
    expect(
      within(artifactsRegion).queryByRole("link", {
        name: pageTitleForNav(NavId.Insights),
      })
    ).toBeNull();
    expect(
      within(artifactsRegion).queryByRole("link", {
        name: pageTitleForNav(NavId.Dashboard),
      })
    ).toBeNull();
  });

  it("still renders Dashboard outside the Artifacts section", () => {
    renderSidebar();
    const artifactsRegion = artifactsSectionBody();
    const dashboardLink = screen.getByRole("link", { name: "Dashboard" });
    expect(artifactsRegion.contains(dashboardLink)).toBe(false);
  });
});

describe("desktop Artifacts nav section — topbar breadcrumb", () => {
  it("leads the Sessions list trail with the Artifacts section crumb", () => {
    expect(listBreadcrumbLabels(NavId.Sessions)).toEqual([
      "Artifacts",
      "Sessions",
    ]);
    expect(listBreadcrumbLabels(NavId.Branches)).toEqual([
      "Artifacts",
      "Branches",
    ]);
    expect(listBreadcrumbLabels(NavId.Dashboard)).toEqual(["Dashboard"]);
  });
});

function listBreadcrumbLabels(navId: NavId): string[] {
  return buildBreadcrumbs({
    agentsListHref: hrefForNavId(NavId.Agents),
    branchBackHref: hrefForNavId(NavId.Branches),
    branchBackLabel: BranchBackLabel.Branches,
    detailAgentSlug: null,
    detailBranchId: null,
    detailSessionId: null,
    detailTitle: null,
    detailTitleSettled: false,
    navId,
    sessionsListHref: hrefForNavId(NavId.Sessions),
  }).map((crumb) => crumb.label);
}

function artifactsSectionBody(): HTMLElement {
  const toggle = screen.getByRole("button", { name: "Artifacts" });
  const controlledId = toggle.getAttribute("aria-controls");
  if (!controlledId) {
    throw new Error("Artifacts toggle is missing aria-controls");
  }
  const body = document.getElementById(controlledId);
  if (!body) {
    throw new Error(`No element with id ${controlledId}`);
  }
  return body;
}

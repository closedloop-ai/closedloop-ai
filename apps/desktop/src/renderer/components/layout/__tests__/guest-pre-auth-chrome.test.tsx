import { SidebarProvider } from "@closedloop-ai/design-system/components/ui/sidebar";
import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu";
import { GETTING_STARTED_CARD_LABEL } from "@repo/app/onboarding/components/getting-started-card-shell";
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
import { stubLocalStorage } from "../../../__tests__/local-storage-stub";
import { NavId } from "../../../navigation/route-table";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import {
  dashboardOnboardedStorageKey,
  writeFlag,
} from "../../dashboard/dashboard-storage-keys";
import { seedDashboardRecord } from "../../onboarding/__tests__/guest-guided-onboarding-handoff-fixtures";
import { Sidebar } from "../Sidebar";
import { Topbar } from "../Topbar";

const SIGN_UP_LABEL =
  WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.CreateAccount];
const ACCOUNT_MENU_TRIGGER_NAME = "Open account menu";

beforeAll(() => {
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: class {
      disconnect = vi.fn();
      observe = vi.fn();
      unobserve = vi.fn();
    },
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
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {},
  });
  stubLocalStorage();
  writeFlag(dashboardOnboardedStorageKey);
  seedDashboardRecord();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderChrome() {
  const memoryNav = createMemoryNavigation({ initialPath: "/sessions" });
  return render(
    <DesktopAppCoreProvider>
      <NavigationProvider adapter={memoryNav.adapter}>
        <SidebarProvider>
          <Sidebar activeNav={NavId.Sessions} />
          <Topbar breadcrumbs={[{ label: "Sessions" }]} />
        </SidebarProvider>
      </NavigationProvider>
    </DesktopAppCoreProvider>
  );
}

describe("guest pre-auth chrome (ISS-5112)", () => {
  it("reads the footer trigger as Guest, naming no account the guest does not have", async () => {
    renderChrome();

    const trigger = await screen.findByRole("button", {
      name: ACCOUNT_MENU_TRIGGER_NAME,
    });
    expect(trigger.textContent).toContain("Guest");
    expect(screen.queryByText("Account")).toBeNull();
  });

  it("keeps Settings and Diagnostics reachable in guest mode", async () => {
    renderChrome();

    const trigger = await screen.findByRole("button", {
      name: ACCOUNT_MENU_TRIGGER_NAME,
    });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });

    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getByRole("menuitem", { name: "Settings" })
        .getAttribute("href")
    ).toBe("/settings");
    expect(
      within(menu)
        .getByRole("menuitem", { name: "Diagnostics" })
        .getAttribute("href")
    ).toBe("/diagnostics");
    expect(within(menu).getByRole("menuitem", { name: "Theme" })).toBeDefined();
  });

  it("offers the account from inside that same menu", async () => {
    renderChrome();

    const trigger = await screen.findByRole("button", {
      name: ACCOUNT_MENU_TRIGGER_NAME,
    });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });

    const menu = await screen.findByRole("menu");
    fireEvent.click(
      within(menu).getByRole("menuitem", { name: SIGN_UP_LABEL })
    );

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("button", { name: "Continue with GitHub" })
    ).toBeDefined();
  });

  it("keeps the standing offer OFF the window chrome", async () => {
    renderChrome();

    await screen.findByRole("button", { name: ACCOUNT_MENU_TRIGGER_NAME });

    const offers = screen.getAllByRole("button", { name: SIGN_UP_LABEL });
    expect(offers).toHaveLength(1);
    expect(offers[0]?.closest("section")?.getAttribute("aria-label")).toBe(
      GETTING_STARTED_CARD_LABEL
    );
  });
});

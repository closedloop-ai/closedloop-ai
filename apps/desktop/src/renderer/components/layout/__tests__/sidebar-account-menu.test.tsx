import { SidebarProvider } from "@closedloop-ai/design-system/components/ui/sidebar";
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
import { pageTitleForNav } from "../../../navigation/nav-config";
import { NavId } from "../../../navigation/route-table";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import { Sidebar } from "../Sidebar";

const guidedGettingStartedCardSpy = vi.hoisted(() => vi.fn());
const ACCOUNT_MENU_TRIGGER_NAME = "Open account menu";

vi.mock("@repo/app/onboarding/components/guided-getting-started-card", () => ({
  GuidedGettingStartedCard: (props: Record<string, unknown>) => {
    guidedGettingStartedCardSpy(props);
    return null;
  },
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
  guidedGettingStartedCardSpy.mockClear();
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {},
  });
});

afterEach(() => {
  cleanup();
});

function renderSidebar(activeNav: NavId, initialPath = "/sessions") {
  const memoryNav = createMemoryNavigation({ initialPath });
  return render(
    <DesktopAppCoreProvider>
      <NavigationProvider adapter={memoryNav.adapter}>
        <SidebarProvider>
          <Sidebar activeNav={activeNav} />
        </SidebarProvider>
      </NavigationProvider>
    </DesktopAppCoreProvider>
  );
}

describe("Sidebar footer account menu (ISS-4478)", () => {
  it("hosts Settings and Diagnostics in the account menu, not the top-level nav", async () => {
    renderSidebar(NavId.Sessions);

    expect(
      screen.queryByRole("link", { name: pageTitleForNav(NavId.Settings) })
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: pageTitleForNav(NavId.Diagnostics) })
    ).toBeNull();

    const trigger = await screen.findByRole("button", {
      name: ACCOUNT_MENU_TRIGGER_NAME,
    });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });

    const menu = await screen.findByRole("menu");
    const settingsItem = within(menu).getByRole("menuitem", {
      name: "Settings",
    });
    const diagnosticsItem = within(menu).getByRole("menuitem", {
      name: "Diagnostics",
    });
    expect(settingsItem.getAttribute("href")).toBe("/settings");
    expect(diagnosticsItem.getAttribute("href")).toBe("/diagnostics");

    const accountItemNames = within(menu)
      .getAllByRole("menuitem")
      .map((item) => item.textContent);
    const settingsIndex = accountItemNames.findIndex((text) =>
      text?.includes("Settings")
    );
    const diagnosticsIndex = accountItemNames.findIndex((text) =>
      text?.includes("Diagnostics")
    );
    expect(settingsIndex).toBeGreaterThanOrEqual(0);
    expect(settingsIndex).toBeLessThan(diagnosticsIndex);

    expect(within(menu).getByRole("menuitem", { name: "Theme" })).toBeDefined();
  });

  it("labels the trigger as an account slot, not product branding", async () => {
    renderSidebar(NavId.Sessions);

    const trigger = await screen.findByRole("button", {
      name: ACCOUNT_MENU_TRIGGER_NAME,
    });
    expect(trigger.textContent).toContain("Guest");
    expect(trigger.textContent).not.toContain("Closedloop Gateway");
  });
});

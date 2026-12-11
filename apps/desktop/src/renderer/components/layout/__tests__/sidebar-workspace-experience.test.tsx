import { SidebarProvider } from "@closedloop-ai/design-system/components/ui/sidebar";
import {
  OnboardingHost,
  PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WORKSPACE_MENU_TRIGGER_LABEL,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu";
import {
  GETTING_STARTED_CARD_LABEL,
  GETTING_STARTED_STEP_CONTENT,
} from "@repo/app/onboarding/components/getting-started-card-shell";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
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
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { stubLocalStorage } from "../../../__tests__/local-storage-stub";
import { NavId } from "../../../navigation/route-table";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import type * as AdapterModule from "../../../workspace-menu-host/desktop-workspace-menu-host-adapter";
import {
  dashboardOnboardedStorageKey,
  writeFlag,
} from "../../dashboard/dashboard-storage-keys";
import { seedDashboardRecord } from "../../onboarding/__tests__/guest-guided-onboarding-handoff-fixtures";
import { INVITE_SPOTLIGHT_INVITE_LABEL } from "../../onboarding/invite-spotlight";
import { Sidebar } from "../Sidebar";

const INVITE_TEST_ID = "invite-team-dialog";
const GUIDED_CARD_TEST_ID = "guided-getting-started-card";
const THEME_ITEM_NAME = "Theme";

const authState = vi.hoisted(() => ({
  status: "authenticated" as string,
}));
const identityState = vi.hoisted(() => ({
  identity: null as {
    organizationName: string | null;
    email: string;
    firstName: string | null;
    lastName: string | null;
  } | null,
  isResolved: false,
}));
const adapterFactory = vi.hoisted(() => ({ calls: 0 }));
const guidedCardProps = vi.hoisted(() => ({
  last: null as Record<string, unknown> | null,
}));

vi.mock(
  "../../../shared-agent-sessions/desktop-auth-provider",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../shared-agent-sessions/desktop-auth-provider")
      >();
    return {
      ...actual,
      useDesktopAuth: () => ({
        state: { status: authState.status, userId: "user_1" },
        signOut: () => Promise.resolve(),
        signIn: () => Promise.resolve(),
      }),
    };
  }
);
vi.mock("../../../shared-agent-sessions/use-desktop-identity", () => ({
  useDesktopIdentity: () => identityState,
}));
vi.mock(
  "../../../workspace-menu-host/desktop-workspace-menu-host-adapter",
  async (importOriginal) => {
    const actual = await importOriginal<typeof AdapterModule>();
    return {
      ...actual,
      createDesktopWorkspaceMenuHostAdapter: (
        ...args: Parameters<typeof actual.createDesktopWorkspaceMenuHostAdapter>
      ) => {
        adapterFactory.calls += 1;
        return actual.createDesktopWorkspaceMenuHostAdapter(...args);
      },
    };
  }
);
vi.mock("@repo/app/organizations/components/invite-team-dialog", () => ({
  InviteTeamDialog: ({ trigger }: { trigger?: React.ReactNode }) => (
    <div data-testid="invite-team-dialog">{trigger}</div>
  ),
}));
vi.mock("@repo/app/onboarding/components/guided-getting-started-card", () => ({
  GuidedGettingStartedCard: (props: Record<string, unknown>) => {
    guidedCardProps.last = props;
    return <div data-testid="guided-getting-started-card" />;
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
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {},
  });
  adapterFactory.calls = 0;
  guidedCardProps.last = null;
  authState.status = DesktopAuthStatus.Authenticated;
  identityState.isResolved = true;
  identityState.identity = {
    organizationName: "Closedloop",
    email: "ada@closedloop.ai",
    firstName: "Ada",
    lastName: "Lovelace",
  };
  stubLocalStorage();
  writeFlag(dashboardOnboardedStorageKey);
  seedDashboardRecord();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderSidebar(
  enabledFlags: readonly string[] = [],
  initialPath = "/sessions"
) {
  const memoryNav = createMemoryNavigation({ initialPath });
  return render(
    <DesktopAppCoreProvider>
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
      >
        <NavigationProvider adapter={memoryNav.adapter}>
          <SidebarProvider>
            <Sidebar activeNav={NavId.Sessions} />
          </SidebarProvider>
        </NavigationProvider>
      </FeatureFlagAdapterProvider>
    </DesktopAppCoreProvider>
  );
}

function header(): HTMLElement | null {
  return document.querySelector('[data-sidebar="header"]');
}

function footer(): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    '[data-sidebar="footer"]'
  );
  if (!element) {
    throw new Error("sidebar footer not rendered");
  }
  return element;
}

function chrome() {
  const head = header();
  return {
    headerTrigger: head
      ? within(head).queryByRole("button", {
          name: WORKSPACE_MENU_TRIGGER_LABEL,
        })
      : null,
    footerTrigger: within(footer()).queryByRole("button", {
      name: WORKSPACE_MENU_TRIGGER_LABEL,
    }),
    guidedCard: within(footer()).queryByTestId(GUIDED_CARD_TEST_ID),
    invite: within(footer()).queryByTestId(INVITE_TEST_ID),
  };
}

function headerTrigger(): HTMLElement {
  const trigger = chrome().headerTrigger;
  if (!trigger) {
    throw new Error("the workspace menu trigger is not in the sidebar header");
  }
  return trigger;
}

function sidebarRegionOrder(): string[] {
  return Array.from(
    document.querySelectorAll(
      '[data-sidebar="header"], [data-sidebar="content"], [data-sidebar="footer"]'
    )
  ).map((element) => element.getAttribute("data-sidebar") ?? "");
}

async function openMenu(trigger: HTMLElement): Promise<HTMLElement> {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  return await screen.findByRole("menu");
}

function menuItemNames(menu: HTMLElement): string[] {
  return within(menu)
    .getAllByRole("menuitem")
    .map((item) => item.textContent ?? "");
}

describe("Sidebar — workspace chrome (ISS-8370 D7)", () => {
  it("puts the workspace menu at the top of navigation, holds the invite entry there (ISS-10362), and drops the footer account menu", async () => {
    renderSidebar();

    const facts = chrome();
    expect(facts.footerTrigger).toBeNull();
    expect(facts.invite).toBeNull();
    expect(facts.guidedCard).not.toBeNull();
    expect(sidebarRegionOrder()).toEqual(["header", "content", "footer"]);
    expect(adapterFactory.calls).toBeGreaterThan(0);

    const menu = await openMenu(headerTrigger());
    const names = menuItemNames(menu);
    expect(names).toEqual([
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings],
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Diagnostics],
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Invite],
      THEME_ITEM_NAME,
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.LogOut],
    ]);
    expect(within(menu).getByText("ada@closedloop.ai")).toBeDefined();
    for (const absent of [
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Members],
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.SwitchWorkspace],
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.CreateWorkspace],
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.DownloadDesktop],
    ]) {
      expect(within(menu).queryByText(absent)).toBeNull();
    }
    expect(
      within(menu)
        .getByRole("menuitem", {
          name: WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings],
        })
        .getAttribute("href")
    ).toBe("/settings");
    expect(
      within(menu)
        .getByRole("menuitem", {
          name: WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Diagnostics],
        })
        .getAttribute("href")
    ).toBe("/diagnostics");
  });

  it("keeps the guided-onboarding recovery card in the footer (ISS-8353)", () => {
    renderSidebar();

    expect(chrome().guidedCard).not.toBeNull();
    expect(guidedCardProps.last).toEqual(
      expect.objectContaining({
        analysisStarted: true,
        host: OnboardingHost.Desktop,
        syncConsentReadSettled: true,
      })
    );
  });

  it("keeps the guest arm: a signed-out desktop gets the account door plus Settings and Diagnostics, and no Log out", async () => {
    authState.status = DesktopAuthStatus.SignedOut;
    identityState.identity = null;
    renderSidebar();

    const menu = await openMenu(headerTrigger());

    expect(menuItemNames(menu)).toEqual([
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.SignIn],
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.CreateAccount],
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings],
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Diagnostics],
      THEME_ITEM_NAME,
    ]);
  });
});

describe("Sidebar — invite placement (ISS-10362)", () => {
  it("moves the invite entry into the workspace menu, leaving none behind in the footer", async () => {
    renderSidebar([]);

    expect(chrome().invite).toBeNull();

    const menu = await openMenu(headerTrigger());
    expect(menuItemNames(menu)).toContain(
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Invite]
    );
    expect(
      menuItemNames(menu).filter(
        (name) =>
          name === WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Invite]
      )
    ).toHaveLength(1);
  });

  it("keeps the footer entry when the workspace menu cannot show one", async () => {
    identityState.identity = null;
    identityState.isResolved = true;

    renderSidebar([]);

    expect(chrome().invite).not.toBeNull();
    const menu = await openMenu(headerTrigger());
    expect(menuItemNames(menu)).not.toContain(
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Invite]
    );
    expect(menuItemNames(menu)).toContain(
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]
    );
  });

  it("keeps the footer entry while the identity read is still in flight", async () => {
    identityState.identity = null;
    identityState.isResolved = false;

    renderSidebar([]);

    expect(chrome().invite).not.toBeNull();
    const menu = await openMenu(headerTrigger());
    expect(menuItemNames(menu)).not.toContain(
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Invite]
    );
    expect(menuItemNames(menu)).toContain(
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]
    );
  });

  it("replaces the guest's invite door with the Getting started module", async () => {
    authState.status = DesktopAuthStatus.SignedOut;
    identityState.identity = null;

    renderSidebar([]);

    expect(
      within(footer()).queryByRole("button", {
        name: INVITE_SPOTLIGHT_INVITE_LABEL,
      })
    ).toBeNull();
    const gettingStarted = within(footer()).getByRole("region", {
      name: GETTING_STARTED_CARD_LABEL,
    });
    expect(
      within(gettingStarted).getByRole("button", {
        name: GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.CreateAccount]
          .label,
      }).textContent
    ).toContain(
      GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.CreateAccount].label
    );

    const menu = await openMenu(headerTrigger());
    expect(menuItemNames(menu)).not.toContain(
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Invite]
    );
  });

  it("gives a guest no invite row and reserves no space for one", () => {
    identityState.identity = null;
    identityState.isResolved = false;
    renderSidebar();
    expect(chrome().invite).not.toBeNull();
    expect(footer().className).toContain("pb-0");
    cleanup();

    authState.status = DesktopAuthStatus.SignedOut;
    identityState.identity = null;
    renderSidebar();

    expect(chrome().invite).toBeNull();
    expect(footer().className).toContain("pb-1");
    expect(
      within(footer()).getByRole("region", { name: GETTING_STARTED_CARD_LABEL })
    ).not.toBeNull();
  });

  it("never offers desktop the manage-members row either way", async () => {
    renderSidebar([]);

    const menu = await openMenu(headerTrigger());
    expect(menuItemNames(menu)).not.toContain(
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Members]
    );
  });
});

import { SidebarProvider } from "@closedloop-ai/design-system/components/ui/sidebar";
import {
  isWorkspaceMenuEntryRendered,
  WORKSPACE_MENU_ENTRY_IDS,
  WORKSPACE_MENU_ENTRY_LABEL,
  WORKSPACE_MENU_TRIGGER_LABEL,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu";
import { WorkspaceMenu } from "@repo/app/settings/v2/components/workspace-menu/workspace-menu";
import { WorkspaceMenuHostAdapterProvider } from "@repo/app/shared/workspace-menu-host/provider";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DesktopAuthStatus } from "../../../shared/contracts";
import {
  createDesktopWorkspaceMenuHostAdapter,
  type DesktopWorkspaceMenuHostInput,
  toDesktopWorkspaceMenuCapabilities,
} from "../desktop-workspace-menu-host-adapter";

vi.mock("@repo/app/organizations/components/invite-team-dialog", () => ({
  InviteTeamDialog: () => null,
}));

function input(
  overrides: Partial<DesktopWorkspaceMenuHostInput> = {}
): DesktopWorkspaceMenuHostInput {
  return {
    identity: null,
    authStatus: DesktopAuthStatus.Authenticated,
    isResolved: true,
    diagnosticsHref: "/diagnostics",
    signOut: () => Promise.resolve(),
    requestAccount: () => undefined,
    requestSignIn: () => undefined,
    ...overrides,
  };
}

function renderDesktopMenu(
  overrides: Partial<DesktopWorkspaceMenuHostInput> = {}
): HTMLElement {
  render(
    <NavigationProvider
      adapter={createMemoryNavigation({ initialPath: "/dashboard" }).adapter}
    >
      <SidebarProvider>
        <WorkspaceMenuHostAdapterProvider
          adapter={createDesktopWorkspaceMenuHostAdapter(input(overrides))}
        >
          <WorkspaceMenu />
        </WorkspaceMenuHostAdapterProvider>
      </SidebarProvider>
    </NavigationProvider>
  );
  fireEvent.pointerDown(
    screen.getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL }),
    { button: 0, ctrlKey: false }
  );
  return screen.getByRole("menu");
}

describe("the desktop menu on a failed identity read", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("opens, and names Settings and Diagnostics", () => {
    const menu = renderDesktopMenu();

    expect(
      within(menu).getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]
      )
    ).toBeTruthy();
    expect(
      within(menu).getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Diagnostics]
      )
    ).toBeTruthy();
    expect(screen.getByText("Account unavailable")).toBeTruthy();
  });

  test("a lapsed session can sign out from it", () => {
    const signOut = vi.fn(() => Promise.resolve());
    const menu = renderDesktopMenu({
      authStatus: DesktopAuthStatus.RefreshFailed,
      signOut,
    });

    fireEvent.click(
      within(menu).getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.LogOut]
      )
    );

    expect(signOut).toHaveBeenCalledTimes(1);
  });

  test("a still-loading identity reaches Settings too (AC3)", () => {
    const menu = renderDesktopMenu({ isResolved: false });

    expect(
      within(menu).getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]
      )
    ).toBeTruthy();
    expect(screen.getByText("Loading")).toBeTruthy();
  });
});

describe("every Ready entry reaches the projected menu (ISS-11400)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test.each([
    ["Error", { identity: null }],
    ["Pending", { isResolved: false }],
    ["Guest", { authStatus: DesktopAuthStatus.SignedOut, identity: null }],
  ] as const)("%s", (_standing, overrides) => {
    const capabilities = toDesktopWorkspaceMenuCapabilities(input(overrides));
    const ready = WORKSPACE_MENU_ENTRY_IDS.filter((entry) =>
      isWorkspaceMenuEntryRendered(capabilities[entry])
    );
    expect(ready.length).toBeGreaterThan(0);

    const menu = renderDesktopMenu(overrides);
    for (const entry of ready) {
      expect(
        within(menu).getByText(WORKSPACE_MENU_ENTRY_LABEL[entry])
      ).toBeTruthy();
    }
  });
});

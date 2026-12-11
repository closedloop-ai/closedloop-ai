import { buildMembersSettingsRoute } from "@repo/api/src/types/settings-route-links";
import {
  DESKTOP_OMITTED_WORKSPACE_MENU_ENTRIES,
  WORKSPACE_MENU_ENTRY_IDS,
  WORKSPACE_MENU_ENTRY_LABEL,
  WORKSPACE_MENU_TRIGGER_LABEL,
  WorkspaceMenuCapabilityReason,
  WorkspaceMenuEntryId,
  WorkspaceMenuProjectionStatus,
  workspaceMenuCapabilityError,
  workspaceMenuCapabilityReady,
  workspaceMenuCapabilityUnavailable,
} from "@repo/api/src/types/workspace-menu";
import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, test, vi } from "vitest";
import { FeatureFlagAdapterProvider } from "../../../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../../../shared/feature-flags/static-feature-flag-adapter";
import { WorkspaceMenuHostAdapterProvider } from "../../../../../shared/workspace-menu-host/provider";
import {
  buildDesktopWorkspaceMenuCapabilities,
  buildWebWorkspaceMenuCapabilities,
} from "../../../../../shared/workspace-menu-host/workspace-menu-capabilities";
import type { WorkspaceMenuHostAdapter } from "../../../../../shared/workspace-menu-host/workspace-menu-host-adapter";
import {
  createDesktopGuestWorkspaceMenuHostAdapterFixture,
  createDesktopWorkspaceMenuHostAdapterFixture,
  createWebWorkspaceMenuHostAdapterFixture,
  READY_WORKSPACE_MENU_PROJECTION,
} from "../../../../../shared/workspace-menu-host/workspace-menu-host-fixtures";
import { WorkspaceMenu } from "../workspace-menu";
import { DOWNLOAD_LOOKUP_FAILED_DETAIL } from "../workspace-menu-download-item";

vi.mock("@repo/app/organizations/components/invite-team-dialog", () => ({
  InviteTeamDialog: ({ open }: { open?: boolean }) =>
    open ? <div data-testid="invite-team-dialog-open" /> : null,
}));

function wrap(children: ReactNode): ReactNode {
  return (
    <NavigationProvider
      adapter={
        createMemoryNavigation({
          initialPath: "/dashboard",
          orgSlug: "closedloop",
        }).adapter
      }
    >
      <SidebarProvider>{children}</SidebarProvider>
    </NavigationProvider>
  );
}

function renderMenu(adapter: WorkspaceMenuHostAdapter | null): void {
  render(
    wrap(
      adapter ? (
        <WorkspaceMenuHostAdapterProvider adapter={adapter}>
          <WorkspaceMenu />
        </WorkspaceMenuHostAdapterProvider>
      ) : (
        <WorkspaceMenu />
      )
    )
  );
}

function openMenu(): HTMLElement {
  fireEvent.pointerDown(
    screen.getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL }),
    { button: 0, ctrlKey: false }
  );
  return screen.getByRole("menu");
}

const OMITTED_ON_DESKTOP = DESKTOP_OMITTED_WORKSPACE_MENU_ENTRIES;

const ACTIVE_WORKSPACE_NAME = /Closedloop/;
const THEME_ROW_LABEL = "Theme";
const STILL_SIGNED_IN = /still signed in/i;

describe("shared presentation", () => {
  test("both hosts expose the same trigger name, not an org switcher", () => {
    const { unmount } = render(
      wrap(
        <WorkspaceMenuHostAdapterProvider
          adapter={createWebWorkspaceMenuHostAdapterFixture()}
        >
          <WorkspaceMenu />
        </WorkspaceMenuHostAdapterProvider>
      )
    );
    expect(
      screen.getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL })
    ).toBeTruthy();
    unmount();

    renderMenu(createDesktopWorkspaceMenuHostAdapterFixture());
    expect(
      screen.getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL })
    ).toBeTruthy();
  });
});

describe("desktop item set", () => {
  test("renders none of the entries the contract omits on desktop", () => {
    renderMenu(createDesktopWorkspaceMenuHostAdapterFixture());
    openMenu();

    expect(
      screen.getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]
      )
    ).toBeTruthy();

    for (const entry of OMITTED_ON_DESKTOP) {
      expect(screen.queryByText(WORKSPACE_MENU_ENTRY_LABEL[entry])).toBeNull();
    }
  });

  test("keeps Diagnostics, Settings and Log out", () => {
    renderMenu(createDesktopWorkspaceMenuHostAdapterFixture());
    openMenu();

    for (const entry of [
      WorkspaceMenuEntryId.Settings,
      WorkspaceMenuEntryId.Diagnostics,
      WorkspaceMenuEntryId.LogOut,
    ]) {
      expect(screen.getByText(WORKSPACE_MENU_ENTRY_LABEL[entry])).toBeTruthy();
    }
  });

  test("states the signed-in address, which it has no submenu to carry", () => {
    renderMenu(createDesktopWorkspaceMenuHostAdapterFixture());
    openMenu();

    expect(screen.getByText("ada@closedloop.ai")).toBeTruthy();
  });
});

describe("web item set", () => {
  test("renders the top-level entries desktop omits, Members included", () => {
    renderMenu(createWebWorkspaceMenuHostAdapterFixture());
    openMenu();

    for (const entry of [
      WorkspaceMenuEntryId.SwitchWorkspace,
      WorkspaceMenuEntryId.DownloadDesktop,
      WorkspaceMenuEntryId.Members,
    ]) {
      expect(screen.getByText(WORKSPACE_MENU_ENTRY_LABEL[entry])).toBeTruthy();
    }
  });

  test("names the Members deep link by contract, not by hand", () => {
    renderMenu(createWebWorkspaceMenuHostAdapterFixture());
    openMenu();

    const members = screen.getByText(
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Members]
    );
    expect(members.closest("a")?.getAttribute("href")).toBe(
      `/closedloop${buildMembersSettingsRoute()}`
    );
  });

  test("renders the download entry inert when the release read failed", () => {
    renderMenu(
      createWebWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuCapabilities: () =>
          buildWebWorkspaceMenuCapabilities({
            download: workspaceMenuCapabilityError(
              WorkspaceMenuCapabilityReason.ReadFailed
            ),
          }),
        useWorkspaceMenuProjection: () => ({
          ...READY_WORKSPACE_MENU_PROJECTION,
          downloadUrl: null,
        }),
      })
    );
    openMenu();

    expect(
      screen.getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]
      )
    ).toBeTruthy();
    const entry = screen.getByText(
      WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.DownloadDesktop]
    );
    expect(entry.closest('[aria-disabled="true"]')).not.toBeNull();
    expect(entry.closest("a")).toBeNull();
  });
});

describe("capability is what hides an entry", () => {
  test("an unavailable download stays absent even when a url resolved", () => {
    renderMenu(
      createWebWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuCapabilities: () =>
          buildWebWorkspaceMenuCapabilities({
            download: workspaceMenuCapabilityUnavailable(
              WorkspaceMenuCapabilityReason.NotSupportedOnHost
            ),
          }),
      })
    );
    openMenu();

    expect(
      screen.getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]
      )
    ).toBeTruthy();
    expect(
      screen.queryByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.DownloadDesktop]
      )
    ).toBeNull();
  });

  test("an unavailable log out is absent on a signed-in menu", () => {
    renderMenu(
      createDesktopWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuCapabilities: () => ({
          ...buildDesktopWorkspaceMenuCapabilities({ isGuest: false }),
          [WorkspaceMenuEntryId.LogOut]: workspaceMenuCapabilityUnavailable(
            WorkspaceMenuCapabilityReason.SignedOut
          ),
        }),
      })
    );
    openMenu();

    expect(
      screen.getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]
      )
    ).toBeTruthy();
    expect(
      screen.queryByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.LogOut]
      )
    ).toBeNull();
  });
});

describe("actions", () => {
  test("log out dispatches the host's own sign-out", () => {
    const signOut = vi.fn(() => Promise.resolve());
    renderMenu(createDesktopWorkspaceMenuHostAdapterFixture({ signOut }));
    openMenu();

    fireEvent.click(
      screen.getByText(WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.LogOut])
    );

    expect(signOut).toHaveBeenCalledTimes(1);
  });

  test("the guest door requests an account", () => {
    const requestAccount = vi.fn();
    renderMenu(
      createDesktopGuestWorkspaceMenuHostAdapterFixture({ requestAccount })
    );
    openMenu();

    fireEvent.click(
      screen.getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.CreateAccount]
      )
    );

    expect(requestAccount).toHaveBeenCalledTimes(1);
  });

  test("a guest can sign in directly while account creation stays available", () => {
    const requestAccount = vi.fn();
    const requestSignIn = vi.fn();
    renderMenu(
      createDesktopGuestWorkspaceMenuHostAdapterFixture({
        requestAccount,
        requestSignIn,
      })
    );
    const menu = openMenu();

    expect(
      within(menu).getByRole("menuitem", {
        name: WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.CreateAccount],
      })
    ).toBeTruthy();
    fireEvent.click(
      within(menu).getByRole("menuitem", {
        name: WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.SignIn],
      })
    );

    expect(requestSignIn).toHaveBeenCalledTimes(1);
    expect(requestAccount).not.toHaveBeenCalled();
  });

  test("an older adapter without sign-in does not render an inert entry", () => {
    renderMenu(createDesktopGuestWorkspaceMenuHostAdapterFixture());
    const menu = openMenu();
    expect(
      within(menu).queryByRole("menuitem", {
        name: WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.SignIn],
      })
    ).toBeNull();
  });

  test("a guest keeps Settings but is offered no log out", () => {
    renderMenu(createDesktopGuestWorkspaceMenuHostAdapterFixture());
    openMenu();

    expect(
      screen.getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]
      )
    ).toBeTruthy();
    expect(
      screen.queryByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.LogOut]
      )
    ).toBeNull();
  });
});

describe("theme row", () => {
  test("both projections offer it, on the host that omits most other entries", () => {
    renderMenu(createDesktopWorkspaceMenuHostAdapterFixture());
    openMenu();
    expect(screen.getByText(THEME_ROW_LABEL)).toBeTruthy();

    cleanup();

    renderMenu(createDesktopGuestWorkspaceMenuHostAdapterFixture());
    openMenu();
    expect(screen.getByText(THEME_ROW_LABEL)).toBeTruthy();
  });
});

describe("review fixes (cr-53485 follow-up)", () => {
  test("re-picking the active workspace does not switch or navigate", () => {
    const switchWorkspace = vi.fn(() => Promise.resolve());
    renderMenu(createWebWorkspaceMenuHostAdapterFixture({ switchWorkspace }));
    openMenu();

    fireEvent.click(
      screen.getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.SwitchWorkspace]
      )
    );
    fireEvent.click(
      screen.getByRole("menuitemradio", { name: ACTIVE_WORKSPACE_NAME })
    );

    expect(switchWorkspace).not.toHaveBeenCalled();
  });

  test("a failed download reads as an outage, not as an absent feature", () => {
    renderMenu(
      createWebWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuCapabilities: () =>
          buildWebWorkspaceMenuCapabilities({
            download: workspaceMenuCapabilityError(
              WorkspaceMenuCapabilityReason.ReadFailed
            ),
          }),
        useWorkspaceMenuProjection: () => ({
          ...READY_WORKSPACE_MENU_PROJECTION,
          downloadUrl: null,
        }),
      })
    );
    openMenu();

    expect(screen.getByText(DOWNLOAD_LOOKUP_FAILED_DETAIL)).toBeTruthy();
  });

  test("a failed sign-out says so instead of closing silently", () => {
    renderMenu(
      createDesktopWorkspaceMenuHostAdapterFixture({
        signOut: () => Promise.reject(new Error("bridge down")),
      })
    );
    openMenu();

    fireEvent.click(
      screen.getByText(WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.LogOut])
    );

    return screen.findByText(STILL_SIGNED_IN).then((node) => {
      expect(node).toBeTruthy();
    });
  });

  test("the email is stated even when the switcher submenu does not render", () => {
    renderMenu(
      createWebWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuCapabilities: () => ({
          ...buildWebWorkspaceMenuCapabilities({
            download: workspaceMenuCapabilityReady(),
          }),
          [WorkspaceMenuEntryId.SwitchWorkspace]:
            workspaceMenuCapabilityUnavailable(
              WorkspaceMenuCapabilityReason.NotSupportedOnHost
            ),
          [WorkspaceMenuEntryId.CreateWorkspace]:
            workspaceMenuCapabilityUnavailable(
              WorkspaceMenuCapabilityReason.NotSupportedOnHost
            ),
        }),
      })
    );
    openMenu();

    expect(screen.getByText("ada@closedloop.ai")).toBeTruthy();
  });
});

describe("degraded states", () => {
  test("says so in words when no host adapter is provided", () => {
    renderMenu(null);

    expect(screen.getByText("Account unavailable")).toBeTruthy();
  });

  test("only the adapter-less mount is disabled — there is nothing to project", () => {
    renderMenu(null);

    expect(
      screen.getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL })
    ).toBeDisabled();
  });

  test("a pending identity reads as loading, not as signed out", () => {
    renderMenu(
      createDesktopWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuProjection: () => ({
          status: WorkspaceMenuProjectionStatus.Pending,
          downloadUrl: null,
        }),
      })
    );

    expect(screen.getByText("Loading")).toBeTruthy();
    expect(screen.queryByText("Guest")).toBeNull();
  });
});

const ERROR_PROJECTION = {
  status: WorkspaceMenuProjectionStatus.Error,
  reason: WorkspaceMenuCapabilityReason.ReadFailed,
  downloadUrl: null,
} as const;

describe("a failed or unsettled projection keeps its destinations (ISS-11400)", () => {
  test("desktop Error opens the menu and reaches Settings and Diagnostics", () => {
    renderMenu(
      createDesktopWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuProjection: () => ERROR_PROJECTION,
      })
    );

    const menu = openMenu();
    for (const entry of [
      WorkspaceMenuEntryId.Settings,
      WorkspaceMenuEntryId.Diagnostics,
      WorkspaceMenuEntryId.LogOut,
    ]) {
      expect(
        within(menu).getByText(WORKSPACE_MENU_ENTRY_LABEL[entry])
      ).toBeTruthy();
    }
    expect(screen.getByText("Account unavailable")).toBeTruthy();
  });

  test("Log out on the Error menu dispatches the host's own sign-out", () => {
    const signOut = vi.fn(() => Promise.resolve());
    renderMenu(
      createDesktopWorkspaceMenuHostAdapterFixture({
        signOut,
        useWorkspaceMenuProjection: () => ERROR_PROJECTION,
      })
    );

    fireEvent.click(
      within(openMenu()).getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.LogOut]
      )
    );

    expect(signOut).toHaveBeenCalledTimes(1);
  });

  test("AC3 — a wedged Pending strands a user identically, so it opens too", () => {
    renderMenu(
      createDesktopWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuProjection: () => ({
          status: WorkspaceMenuProjectionStatus.Pending,
          downloadUrl: null,
        }),
      })
    );

    const menu = openMenu();
    expect(
      within(menu).getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]
      )
    ).toBeTruthy();
    expect(screen.getByText("Loading")).toBeTruthy();
  });

  test("web Error withholds the org-scoped rows and still opens onto Log out", () => {
    renderMenu(
      createWebWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuProjection: () => ERROR_PROJECTION,
        useWorkspaceMenuCapabilities: () => ({
          ...buildWebWorkspaceMenuCapabilities({
            download: workspaceMenuCapabilityReady(),
          }),
          [WorkspaceMenuEntryId.Settings]: workspaceMenuCapabilityError(
            WorkspaceMenuCapabilityReason.ReadFailed
          ),
          [WorkspaceMenuEntryId.Members]: workspaceMenuCapabilityError(
            WorkspaceMenuCapabilityReason.ReadFailed
          ),
        }),
      })
    );

    const menu = openMenu();
    expect(
      within(menu).getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.LogOut]
      )
    ).toBeTruthy();
    expect(
      within(menu).queryByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]
      )
    ).toBeNull();
    expect(
      within(menu).queryByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Members]
      )
    ).toBeNull();
  });

  test("withholding every projected entry still opens onto the theme control", () => {
    renderMenu(
      createDesktopWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuProjection: () => ERROR_PROJECTION,
        useWorkspaceMenuCapabilities: () =>
          Object.fromEntries(
            WORKSPACE_MENU_ENTRY_IDS.map((entry) => [
              entry,
              workspaceMenuCapabilityUnavailable(
                WorkspaceMenuCapabilityReason.ReadFailed
              ),
            ])
          ) as ReturnType<typeof buildDesktopWorkspaceMenuCapabilities>,
      })
    );

    const menu = openMenu();
    expect(within(menu).getByText(THEME_ROW_LABEL)).toBeTruthy();
    expect(
      within(menu).queryByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]
      )
    ).toBeNull();
  });
});

describe("the trigger states its standing in the accessibility tree (AC4)", () => {
  test.each([
    [
      "Error",
      () =>
        createDesktopWorkspaceMenuHostAdapterFixture({
          useWorkspaceMenuProjection: () => ERROR_PROJECTION,
        }),
      "Account unavailable",
    ],
    [
      "Pending",
      () =>
        createDesktopWorkspaceMenuHostAdapterFixture({
          useWorkspaceMenuProjection: () => ({
            status: WorkspaceMenuProjectionStatus.Pending,
            downloadUrl: null,
          }),
        }),
      "Loading",
    ],
    [
      "Guest",
      () => createDesktopGuestWorkspaceMenuHostAdapterFixture(),
      "Guest",
    ],
    [
      "Ready",
      () => createWebWorkspaceMenuHostAdapterFixture(),
      READY_WORKSPACE_MENU_PROJECTION.activeWorkspace.name,
    ],
  ])(
    "%s announces one constant name and its own state as the description",
    (_standing, buildAdapter, expectedDescription) => {
      renderMenu(buildAdapter());

      expect(
        screen.getByRole("button", {
          description: expectedDescription,
          name: WORKSPACE_MENU_TRIGGER_LABEL,
        })
      ).toBeTruthy();
    }
  );

  test("the state never leaks into the accessible NAME", () => {
    renderMenu(
      createDesktopWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuProjection: () => ERROR_PROJECTION,
      })
    );

    const trigger = screen.getByRole("button", {
      name: WORKSPACE_MENU_TRIGGER_LABEL,
    });
    expect(trigger).toHaveAccessibleName(WORKSPACE_MENU_TRIGGER_LABEL);
    expect(trigger).toHaveAccessibleDescription("Account unavailable");
  });
});

function menuWithFlag(
  adapter: WorkspaceMenuHostAdapter,
  enabledFlags: readonly string[]
): ReactNode {
  return wrap(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
    >
      <WorkspaceMenuHostAdapterProvider adapter={adapter}>
        <WorkspaceMenu />
      </WorkspaceMenuHostAdapterProvider>
    </FeatureFlagAdapterProvider>
  );
}

function renderMenuWithFlag(
  adapter: WorkspaceMenuHostAdapter,
  enabledFlags: readonly string[]
) {
  return render(menuWithFlag(adapter, enabledFlags));
}

const INVITE_LABEL = WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Invite];

describe("the invite entry (ISS-10362)", () => {
  test("desktop offers it", () => {
    renderMenuWithFlag(createDesktopWorkspaceMenuHostAdapterFixture(), []);

    expect(within(openMenu()).getByText(INVITE_LABEL)).toBeTruthy();
  });

  test("web keeps its manage-members row and gains no second invite path", () => {
    renderMenuWithFlag(createWebWorkspaceMenuHostAdapterFixture(), []);

    const menu = openMenu();
    expect(within(menu).queryByText(INVITE_LABEL)).toBeNull();
    expect(
      within(menu).getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Members]
      )
    ).toBeTruthy();
  });

  test("the guest menu renders no invite row, and still offers the account door", () => {
    renderMenuWithFlag(createDesktopGuestWorkspaceMenuHostAdapterFixture(), []);

    const menu = openMenu();
    expect(within(menu).queryByText(INVITE_LABEL)).toBeNull();
    expect(
      within(menu).getByText(
        WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.CreateAccount]
      )
    ).toBeTruthy();
  });

  test("selecting the row opens the invite dialog", () => {
    renderMenuWithFlag(createDesktopWorkspaceMenuHostAdapterFixture(), []);

    expect(screen.queryByTestId("invite-team-dialog-open")).toBeNull();
    fireEvent.click(within(openMenu()).getByText(INVITE_LABEL));

    expect(screen.getByTestId("invite-team-dialog-open")).toBeTruthy();
  });
});

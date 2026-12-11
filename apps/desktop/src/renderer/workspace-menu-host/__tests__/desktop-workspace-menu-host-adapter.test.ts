import {
  DESKTOP_OMITTED_WORKSPACE_MENU_ENTRIES,
  isWorkspaceMenuEntryRendered,
  WorkspaceMenuCapabilityReason,
  WorkspaceMenuCapabilityStatus,
  WorkspaceMenuEntryId,
  WorkspaceMenuHostId,
  WorkspaceMenuProjectionStatus,
} from "@repo/api/src/types/workspace-menu";
import { describe, expect, test } from "vitest";
import { DesktopAuthStatus } from "../../../shared/contracts";
import {
  createDesktopWorkspaceMenuHostAdapter,
  type DesktopWorkspaceMenuHostInput,
  toDesktopWorkspaceMenuCapabilities,
  toDesktopWorkspaceMenuProjection,
} from "../desktop-workspace-menu-host-adapter";

function input(
  overrides: Partial<DesktopWorkspaceMenuHostInput> = {}
): DesktopWorkspaceMenuHostInput {
  return {
    identity: {
      organizationName: "Closedloop",
      userName: "Ada Lovelace",
      email: "ada@closedloop.ai",
      organizationImageUrl: "https://img.clerk.com/org-logo",
      userImageUrl: "https://img.clerk.com/user-avatar",
    },
    authStatus: DesktopAuthStatus.Authenticated,
    isResolved: true,
    diagnosticsHref: "/diagnostics",
    signOut: () => Promise.resolve(),
    requestAccount: () => undefined,
    ...overrides,
  };
}

describe("toDesktopWorkspaceMenuProjection", () => {
  test("a signed-out desktop is Guest, not Pending and not Error", () => {
    expect(
      toDesktopWorkspaceMenuProjection(
        input({ authStatus: DesktopAuthStatus.SignedOut, identity: null })
      ).status
    ).toBe(WorkspaceMenuProjectionStatus.Guest);
  });

  test("every mid-sign-in status is Pending, never 'Account unavailable'", () => {
    for (const authStatus of [
      DesktopAuthStatus.Loading,
      DesktopAuthStatus.OpeningBrowser,
      DesktopAuthStatus.AwaitingRedirect,
      DesktopAuthStatus.Exchanging,
    ]) {
      expect(
        toDesktopWorkspaceMenuProjection(
          input({ authStatus, identity: null, isResolved: true })
        ).status
      ).toBe(WorkspaceMenuProjectionStatus.Pending);
    }
  });

  test("a lapsed session is an Error, not a permanent Pending", () => {
    const projection = toDesktopWorkspaceMenuProjection(
      input({ authStatus: DesktopAuthStatus.RefreshFailed, identity: null })
    );

    expect(projection.status).toBe(WorkspaceMenuProjectionStatus.Error);
    if (projection.status !== WorkspaceMenuProjectionStatus.Error) {
      throw new Error("expected an Error projection");
    }
    expect(projection.reason).toBe(WorkspaceMenuCapabilityReason.ReadFailed);
  });

  test("an authenticated identity still fetching is Pending", () => {
    expect(
      toDesktopWorkspaceMenuProjection(
        input({ identity: null, isResolved: false })
      ).status
    ).toBe(WorkspaceMenuProjectionStatus.Pending);
  });

  test("an authenticated read that resolved to nothing is an Error", () => {
    expect(
      toDesktopWorkspaceMenuProjection(input({ identity: null })).status
    ).toBe(WorkspaceMenuProjectionStatus.Error);
  });

  test("a settled identity yields exactly one workspace, slug-less", () => {
    const projection = toDesktopWorkspaceMenuProjection(input());

    if (projection.status !== WorkspaceMenuProjectionStatus.Ready) {
      throw new Error("expected a Ready projection");
    }
    expect(projection.workspaces).toHaveLength(1);
    expect(projection.activeWorkspace.slug).toBeNull();
    expect(projection.activeWorkspace.name).toBe("Closedloop");
    expect(projection.actor.email).toBe("ada@closedloop.ai");
    expect(projection.downloadUrl).toBeNull();
  });
});

describe("createDesktopWorkspaceMenuHostAdapter", () => {
  test("exposes no organization-switching path at all", () => {
    const adapter = createDesktopWorkspaceMenuHostAdapter(input());

    expect(adapter.switchWorkspace).toBeUndefined();
    expect(adapter.createWorkspaceSlot).toBeUndefined();
    expect(adapter.host).toBe(WorkspaceMenuHostId.Desktop);
  });

  test("marks every contract-omitted entry unavailable", () => {
    const capabilities = toDesktopWorkspaceMenuCapabilities(input());

    for (const entry of DESKTOP_OMITTED_WORKSPACE_MENU_ENTRIES) {
      expect(isWorkspaceMenuEntryRendered(capabilities[entry])).toBe(false);
    }
  });

  test("withholds Invite on every standing that mounts no invite controller", () => {
    expect(
      toDesktopWorkspaceMenuCapabilities(
        input({ identity: null, isResolved: false })
      )[WorkspaceMenuEntryId.Invite].status
    ).toBe(WorkspaceMenuCapabilityStatus.Pending);

    const errored = toDesktopWorkspaceMenuCapabilities(
      input({ identity: null })
    )[WorkspaceMenuEntryId.Invite];
    expect(errored.status).toBe(WorkspaceMenuCapabilityStatus.Error);
    if (
      errored.status !== WorkspaceMenuCapabilityStatus.Error &&
      errored.status !== WorkspaceMenuCapabilityStatus.Unavailable
    ) {
      throw new Error("expected a capability carrying a reason");
    }
    expect(errored.reason).toBe(WorkspaceMenuCapabilityReason.ReadFailed);

    expect(
      toDesktopWorkspaceMenuCapabilities(
        input({ authStatus: DesktopAuthStatus.SignedOut, identity: null })
      )[WorkspaceMenuEntryId.Invite].status
    ).toBe(WorkspaceMenuCapabilityStatus.Unavailable);

    expect(
      isWorkspaceMenuEntryRendered(
        toDesktopWorkspaceMenuCapabilities(input())[WorkspaceMenuEntryId.Invite]
      )
    ).toBe(true);
  });

  test("withholds Log out while a sign-in is in flight", () => {
    for (const authStatus of [
      DesktopAuthStatus.Loading,
      DesktopAuthStatus.OpeningBrowser,
      DesktopAuthStatus.AwaitingRedirect,
      DesktopAuthStatus.Exchanging,
    ]) {
      expect(
        toDesktopWorkspaceMenuCapabilities(
          input({ authStatus, identity: null, isResolved: true })
        )[WorkspaceMenuEntryId.LogOut].status
      ).toBe(WorkspaceMenuCapabilityStatus.Pending);
    }
  });

  test("keeps Log out on Error, which is the recovery ISS-11400 exists for", () => {
    for (const standing of [
      input({ authStatus: DesktopAuthStatus.RefreshFailed, identity: null }),
      input({ identity: null }),
    ]) {
      expect(
        isWorkspaceMenuEntryRendered(
          toDesktopWorkspaceMenuCapabilities(standing)[
            WorkspaceMenuEntryId.LogOut
          ]
        )
      ).toBe(true);
    }

    expect(
      toDesktopWorkspaceMenuCapabilities(
        input({ authStatus: DesktopAuthStatus.SignedOut, identity: null })
      )[WorkspaceMenuEntryId.LogOut].status
    ).toBe(WorkspaceMenuCapabilityStatus.Unavailable);
  });

  test("carries the host's Diagnostics destination", () => {
    const adapter = createDesktopWorkspaceMenuHostAdapter(
      input({ diagnosticsHref: "/diagnostics" })
    );

    expect(adapter.diagnosticsHref).toBe("/diagnostics");
  });
});

describe("ISS-11465 workspace menu images", () => {
  test("the org logo and user avatar reach the projection", () => {
    const projection = toDesktopWorkspaceMenuProjection(input());
    if (projection.status !== WorkspaceMenuProjectionStatus.Ready) {
      throw new Error(`expected Ready, got ${projection.status}`);
    }
    expect(projection.activeWorkspace.imageUrl).toBe(
      "https://img.clerk.com/org-logo"
    );
    expect(projection.workspaces[0]?.imageUrl).toBe(
      "https://img.clerk.com/org-logo"
    );
    expect(projection.actor.imageUrl).toBe("https://img.clerk.com/user-avatar");
  });

  test("null images still render, with no image", () => {
    const projection = toDesktopWorkspaceMenuProjection(
      input({
        identity: {
          organizationName: "Closedloop",
          userName: "Ada Lovelace",
          email: "ada@closedloop.ai",
          organizationImageUrl: null,
          userImageUrl: null,
        },
      })
    );
    if (projection.status !== WorkspaceMenuProjectionStatus.Ready) {
      throw new Error(`expected Ready, got ${projection.status}`);
    }
    expect(projection.activeWorkspace.imageUrl).toBeNull();
    expect(projection.actor.imageUrl).toBeNull();
  });
});

import {
  DESKTOP_OMITTED_WORKSPACE_MENU_ENTRIES,
  isWorkspaceMenuEntryRendered,
  WORKSPACE_MENU_ENTRY_IDS,
  WorkspaceMenuCapabilityReason,
  WorkspaceMenuCapabilityStatus,
  WorkspaceMenuEntryId,
  workspaceMenuCapabilityError,
  workspaceMenuCapabilityReady,
} from "@repo/api/src/types/workspace-menu";
import { describe, expect, test } from "vitest";
import {
  buildDesktopWorkspaceMenuCapabilities,
  buildWebWorkspaceMenuCapabilities,
} from "../workspace-menu-capabilities";

const WEB_READY = buildWebWorkspaceMenuCapabilities({
  download: workspaceMenuCapabilityReady(),
});

describe("desktop capability policy", () => {
  test("omits every contract-omitted entry, signed in or guest", () => {
    for (const isGuest of [false, true]) {
      const capabilities = buildDesktopWorkspaceMenuCapabilities({ isGuest });
      for (const entry of DESKTOP_OMITTED_WORKSPACE_MENU_ENTRIES) {
        expect(capabilities[entry].status).toBe(
          WorkspaceMenuCapabilityStatus.Unavailable
        );
        expect(isWorkspaceMenuEntryRendered(capabilities[entry])).toBe(false);
      }
    }
  });

  test("reports every one of them as not-supported, not as a failed read", () => {
    const capabilities = buildDesktopWorkspaceMenuCapabilities({
      isGuest: false,
    });
    for (const entry of DESKTOP_OMITTED_WORKSPACE_MENU_ENTRIES) {
      const capability = capabilities[entry];
      if (capability.status !== WorkspaceMenuCapabilityStatus.Unavailable) {
        throw new Error(`${entry} must be Unavailable on desktop`);
      }
      expect(capability.reason).toBe(
        WorkspaceMenuCapabilityReason.NotSupportedOnHost
      );
    }
  });

  test("keeps Settings and Diagnostics for a guest — the way back in", () => {
    const guest = buildDesktopWorkspaceMenuCapabilities({ isGuest: true });

    expect(
      isWorkspaceMenuEntryRendered(guest[WorkspaceMenuEntryId.Settings])
    ).toBe(true);
    expect(
      isWorkspaceMenuEntryRendered(guest[WorkspaceMenuEntryId.Diagnostics])
    ).toBe(true);
    expect(
      isWorkspaceMenuEntryRendered(guest[WorkspaceMenuEntryId.CreateAccount])
    ).toBe(true);
    expect(
      isWorkspaceMenuEntryRendered(guest[WorkspaceMenuEntryId.SignIn])
    ).toBe(true);
  });

  test("withholds identity-bound entries from a guest", () => {
    const guest = buildDesktopWorkspaceMenuCapabilities({ isGuest: true });

    for (const entry of [WorkspaceMenuEntryId.LogOut]) {
      const capability = guest[entry];
      expect(isWorkspaceMenuEntryRendered(capability)).toBe(false);
      if (capability.status !== WorkspaceMenuCapabilityStatus.Unavailable) {
        throw new Error(`${entry} must be Unavailable for a guest`);
      }
      expect(capability.reason).toBe(WorkspaceMenuCapabilityReason.SignedOut);
    }
  });

  test("reports Members as not-supported, never as signed-out", () => {
    for (const isGuest of [false, true]) {
      const members = buildDesktopWorkspaceMenuCapabilities({ isGuest })[
        WorkspaceMenuEntryId.Members
      ];
      if (members.status !== WorkspaceMenuCapabilityStatus.Unavailable) {
        throw new Error("Members must be Unavailable on desktop");
      }
      expect(members.reason).toBe(
        WorkspaceMenuCapabilityReason.NotSupportedOnHost
      );
      expect(members.reason).not.toBe(WorkspaceMenuCapabilityReason.SignedOut);
    }
  });

  test("keeps Members on web, so the omission is host-scoped", () => {
    expect(
      isWorkspaceMenuEntryRendered(WEB_READY[WorkspaceMenuEntryId.Members])
    ).toBe(true);
  });

  test("offers Diagnostics on desktop, and withholds it from web by default", () => {
    const desktop = buildDesktopWorkspaceMenuCapabilities({ isGuest: false });

    expect(
      isWorkspaceMenuEntryRendered(desktop[WorkspaceMenuEntryId.Diagnostics])
    ).toBe(true);
    expect(
      isWorkspaceMenuEntryRendered(WEB_READY[WorkspaceMenuEntryId.Diagnostics])
    ).toBe(false);
  });

  test("offers Invite to a signed-in desktop and withholds it from a guest", () => {
    expect(
      isWorkspaceMenuEntryRendered(
        buildDesktopWorkspaceMenuCapabilities({ isGuest: false })[
          WorkspaceMenuEntryId.Invite
        ]
      )
    ).toBe(true);

    const guest = buildDesktopWorkspaceMenuCapabilities({ isGuest: true })[
      WorkspaceMenuEntryId.Invite
    ];
    expect(guest.status).toBe(WorkspaceMenuCapabilityStatus.Unavailable);
    expect("reason" in guest && guest.reason).toBe(
      WorkspaceMenuCapabilityReason.SignedOut
    );
  });

  test("keeps Invite off web, which reaches the same job through Members", () => {
    const web = WEB_READY[WorkspaceMenuEntryId.Invite];

    expect(web.status).toBe(WorkspaceMenuCapabilityStatus.Unavailable);
    expect("reason" in web && web.reason).toBe(
      WorkspaceMenuCapabilityReason.NotSupportedOnHost
    );
    expect(
      isWorkspaceMenuEntryRendered(WEB_READY[WorkspaceMenuEntryId.Members])
    ).toBe(true);
  });
});

describe("web capability policy", () => {
  test("offers every entry desktop omits", () => {
    for (const entry of DESKTOP_OMITTED_WORKSPACE_MENU_ENTRIES) {
      expect(isWorkspaceMenuEntryRendered(WEB_READY[entry])).toBe(true);
    }
  });

  test("a failed release read is an Error, never a missing entry", () => {
    const capabilities = buildWebWorkspaceMenuCapabilities({
      download: workspaceMenuCapabilityError(
        WorkspaceMenuCapabilityReason.ReadFailed
      ),
    });
    const download = capabilities[WorkspaceMenuEntryId.DownloadDesktop];

    expect(download.status).toBe(WorkspaceMenuCapabilityStatus.Error);
    expect(download.status).not.toBe(WorkspaceMenuCapabilityStatus.Unavailable);
  });
});

describe("both hosts", () => {
  test("answer for every entry id — no missing keys", () => {
    for (const capabilities of [
      WEB_READY,
      buildDesktopWorkspaceMenuCapabilities({ isGuest: false }),
      buildDesktopWorkspaceMenuCapabilities({ isGuest: true }),
    ]) {
      for (const id of WORKSPACE_MENU_ENTRY_IDS) {
        expect(capabilities[id]).toBeDefined();
        expect(Object.values(WorkspaceMenuCapabilityStatus)).toContain(
          capabilities[id].status
        );
      }
    }
  });

  test("render the same Settings and different switch availability", () => {
    const desktop = buildDesktopWorkspaceMenuCapabilities({ isGuest: false });

    expect(
      isWorkspaceMenuEntryRendered(WEB_READY[WorkspaceMenuEntryId.Settings])
    ).toBe(
      isWorkspaceMenuEntryRendered(desktop[WorkspaceMenuEntryId.Settings])
    );
    expect(
      isWorkspaceMenuEntryRendered(
        WEB_READY[WorkspaceMenuEntryId.SwitchWorkspace]
      )
    ).not.toBe(
      isWorkspaceMenuEntryRendered(
        desktop[WorkspaceMenuEntryId.SwitchWorkspace]
      )
    );
  });
});

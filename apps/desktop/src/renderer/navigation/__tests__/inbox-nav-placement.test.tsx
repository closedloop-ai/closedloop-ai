// @vitest-environment jsdom
import {
  getNotificationEntityPath,
  NotificationEntityKind,
} from "@repo/api/src/types/notification-routes";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { INBOX_NAV_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { NavSection, navItemsForSection, navSectionFor } from "../nav-config";
import { hrefForNavId, matchRoute, NavId } from "../route-table";
import {
  LabsPageOutcome,
  resolveLabsPageOutcome,
  useDesktopNavGates,
} from "../use-nav-gates";

vi.mock("../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuthOptional: () => ({
    state: { status: DesktopAuthStatus.Authenticated },
  }),
}));

vi.mock("../../feature-flags/desktop-feature-flag-provider", () => ({
  useDesktopFeatureFlagsResolved: () => true,
}));

function gatesWith(enabledFlags: readonly string[]) {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
      >
        {children}
      </FeatureFlagAdapterProvider>
    );
  }
  return renderHook(() => useDesktopNavGates(), { wrapper: Wrapper }).result
    .current;
}

describe("ISS-13525 — Desktop Inbox placement and gate", () => {
  it("sits directly below Dashboard, outside Labs", () => {
    expect(
      navItemsForSection(NavSection.Main).map((entry) => entry.id)
    ).toEqual([NavId.Dashboard, NavId.Inbox]);
    expect(navSectionFor(NavId.Inbox)).toBe(NavSection.Main);
  });

  it("the key alone decides the row, with Labs off", () => {
    expect(gatesWith([]).hiddenNavIds).toContain(NavId.Inbox);
    expect(gatesWith([INBOX_NAV_FEATURE_FLAG_KEY]).hiddenNavIds).not.toContain(
      NavId.Inbox
    );
  });

  it("the key alone decides the destination, with Labs off", () => {
    const outcomeFor = (labsItemOn: boolean) =>
      resolveLabsPageOutcome({
        active: true,
        desktopFlagsResolved: true,
        labsItemOn,
        labsNavOn: false,
        pageId: NavId.Inbox,
      });

    expect(outcomeFor(true)).toBe(LabsPageOutcome.Render);
    expect(outcomeFor(false)).not.toBe(LabsPageOutcome.Render);
  });

  it("resolves the Inbox route and the paths its rows link to", () => {
    expect(matchRoute(hrefForNavId(NavId.Inbox))).toMatchObject({
      kind: "nav",
      navId: NavId.Inbox,
    });
    for (const path of [
      getNotificationEntityPath({
        kind: NotificationEntityKind.Session,
        sessionId: "session-1",
      }),
      getNotificationEntityPath({
        branchId: "branch-1",
        kind: NotificationEntityKind.Branch,
      }),
      getNotificationEntityPath({
        kind: NotificationEntityKind.Project,
        projectId: "project-1",
        teamId: "team-1",
      }),
    ]) {
      expect(matchRoute(path)).not.toBeNull();
    }
  });
});

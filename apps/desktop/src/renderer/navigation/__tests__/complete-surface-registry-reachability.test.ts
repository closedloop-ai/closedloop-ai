import {
  COMPLETE_SURFACE_REGISTRY,
  SurfaceMastery,
} from "@repo/app/shared/lib/complete-surface-registry";
import { WEB_SHELL_ROUTE_HREFS } from "@repo/app/shared/lib/primary-nav-destinations";
import {
  ShellNavigationRouteId,
  ShellNavigationSurface,
} from "@repo/app/shared/lib/shell-navigation-contract";
import { describe, expect, it } from "vitest";
import { DESKTOP_SHELL_ROUTE_NAV_IDS } from "../route-table";

const EXPECTED_SINGLE_HOST_SIDE = {
  [ShellNavigationRouteId.MyTasks]: ShellNavigationSurface.Web,
  [ShellNavigationRouteId.LostWork]: ShellNavigationSurface.Web,
  [ShellNavigationRouteId.TokenOpsWaste]: ShellNavigationSurface.Web,
  [ShellNavigationRouteId.TokenCapitalization]: ShellNavigationSurface.Web,
  [ShellNavigationRouteId.Diagnostics]: ShellNavigationSurface.Desktop,
} as const;

describe("registry agrees with the shells' own reachability maps", () => {
  it("lists every single-host route the registry declares, so a new one cannot skip the host check", () => {
    const registrySingleHost = Object.values(ShellNavigationRouteId).filter(
      (id) =>
        COMPLETE_SURFACE_REGISTRY[id].mastery === SurfaceMastery.SingleHost
    );
    expect(Object.keys(EXPECTED_SINGLE_HOST_SIDE).sort()).toEqual(
      registrySingleHost.sort()
    );
  });

  it("puts each single-host route on the host the shell maps expose", () => {
    for (const [routeId, expectedHost] of Object.entries(
      EXPECTED_SINGLE_HOST_SIDE
    )) {
      const id = routeId as ShellNavigationRouteId;
      const entry = COMPLETE_SURFACE_REGISTRY[id];
      expect(entry.mastery, `route "${routeId}"`).toBe(
        SurfaceMastery.SingleHost
      );
      if (entry.mastery !== SurfaceMastery.SingleHost) {
        continue;
      }
      expect(entry.host, `route "${routeId}"`).toBe(expectedHost);
      const onWeb = WEB_SHELL_ROUTE_HREFS[id] !== null;
      const onDesktop = DESKTOP_SHELL_ROUTE_NAV_IDS[id] !== null;
      expect(onWeb, `route "${routeId}" web reachability`).toBe(
        expectedHost === ShellNavigationSurface.Web
      );
      expect(onDesktop, `route "${routeId}" desktop reachability`).toBe(
        expectedHost === ShellNavigationSurface.Desktop
      );
    }
  });

  it("only calls a route mastered or partial when both shells reach it", () => {
    for (const id of Object.values(ShellNavigationRouteId)) {
      const { mastery } = COMPLETE_SURFACE_REGISTRY[id];
      if (
        mastery !== SurfaceMastery.Mastered &&
        mastery !== SurfaceMastery.Partial
      ) {
        continue;
      }
      expect(
        WEB_SHELL_ROUTE_HREFS[id],
        `route "${id}" web href`
      ).not.toBeNull();
      expect(
        DESKTOP_SHELL_ROUTE_NAV_IDS[id],
        `route "${id}" desktop nav id`
      ).not.toBeNull();
    }
  });

  it("only excludes a route both shells map to null", () => {
    for (const id of Object.values(ShellNavigationRouteId)) {
      if (
        COMPLETE_SURFACE_REGISTRY[id].mastery !==
        SurfaceMastery.IntentionallyExcluded
      ) {
        continue;
      }
      expect(WEB_SHELL_ROUTE_HREFS[id], `route "${id}" web href`).toBeNull();
      expect(
        DESKTOP_SHELL_ROUTE_NAV_IDS[id],
        `route "${id}" desktop nav id`
      ).toBeNull();
    }
  });
});

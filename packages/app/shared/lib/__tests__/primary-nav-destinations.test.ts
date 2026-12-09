import { MY_ARTIFACTS_NAV_FLAG_KEY } from "@repo/api/src/types/my-artifacts-nav-flag";
import { describe, expect, it } from "vitest";
import { MY_ARTIFACTS_NAV_LABEL } from "../my-artifacts-nav";
import {
  PRIMARY_NAV_DESTINATIONS,
  PrimaryNavGroup,
  WEB_CANONICAL_LANDING_HREF,
  WEB_SHELL_ROUTE_HREFS,
} from "../primary-nav-destinations";
import {
  SHELL_CANONICAL_LANDING_ROUTE_ID,
  SHELL_NAVIGATION_ITEMS,
  ShellNavigationGateKind,
  ShellNavigationItemKind,
  ShellNavigationRouteId,
  ShellNavigationSurface,
} from "../shell-navigation-contract";

describe("PRIMARY_NAV_DESTINATIONS — Sessions (FEA-4155 / ISS-8022)", () => {
  const sessions = PRIMARY_NAV_DESTINATIONS.find(
    (destination) => destination.path === "/sessions"
  );

  it("leaves Sessions ungated so no reintroduced flag can hide the nav entry", () => {
    expect(sessions).toBeDefined();
    expect(sessions?.featureFlag).toBeUndefined();
  });
});

describe("PRIMARY_NAV_DESTINATIONS — shell navigation contract", () => {
  it("assigns every primary destination to a shell route id with the same web href", () => {
    const shellItemByRouteId = shellItemDescriptorByRouteId();

    for (const destination of PRIMARY_NAV_DESTINATIONS) {
      expect(WEB_SHELL_ROUTE_HREFS[destination.shellRouteId]).toBe(
        destination.path
      );
      expect(
        webFeatureFlagKeysFor(destination.shellRouteId, shellItemByRouteId)
      ).toEqual(
        destination.featureFlag === undefined ? [] : [destination.featureFlag]
      );
    }
  });

  it("covers Web-only Labs routes without conflating My Issues and My Tasks", () => {
    expect(WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.Insights]).toBe(
      "/insights"
    );
    expect(
      WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.Diagnostics]
    ).toBeNull();
    expect(WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.LostWork]).toBe(
      "/insights/lost-work"
    );
    expect(WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.TokenOpsWaste]).toBe(
      "/insights/tokenops-waste"
    );
    expect(
      WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.TokenCapitalization]
    ).toBe("/insights/token-capitalization");
    expect(WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.MyIssues]).toBeNull();
    expect(WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.MyTasks]).toBe(
      "/my-artifacts"
    );
  });

  it("derives the Web Master v2 landing href from the Dashboard shell route", () => {
    const dashboardDestination = PRIMARY_NAV_DESTINATIONS.find(
      (destination) =>
        destination.shellRouteId === ShellNavigationRouteId.Dashboard
    );

    expect(WEB_CANONICAL_LANDING_HREF).toBe(
      WEB_SHELL_ROUTE_HREFS[SHELL_CANONICAL_LANDING_ROUTE_ID]
    );
    expect(WEB_CANONICAL_LANDING_HREF).toBe("/dashboard");
    expect(WEB_CANONICAL_LANDING_HREF).toBe(dashboardDestination?.path);
    expect(WEB_CANONICAL_LANDING_HREF).not.toBe(
      WEB_SHELL_ROUTE_HREFS[ShellNavigationRouteId.MyTasks]
    );
  });
});

function shellItemDescriptorByRouteId() {
  return new Map(
    SHELL_NAVIGATION_ITEMS.filter(
      (item) =>
        item.kind === ShellNavigationItemKind.Route &&
        item.routeId !== undefined
    ).map((item) => [item.routeId, item])
  );
}

function webFeatureFlagKeysFor(
  routeId: ShellNavigationRouteId,
  shellItemByRouteId: ReturnType<typeof shellItemDescriptorByRouteId>
) {
  return (
    shellItemByRouteId
      .get(routeId)
      ?.gates?.[ShellNavigationSurface.Web]?.filter(
        (gate) => gate.kind === ShellNavigationGateKind.WebFeatureFlag
      )
      .map((gate) => gate.key) ?? []
  );
}

describe("ISS-14869 — My Artifacts at the top level", () => {
  it("puts My Artifacts directly under Inbox, before Artifacts, behind its own key", () => {
    const topLevel = PRIMARY_NAV_DESTINATIONS.filter(
      (destination) => destination.group === PrimaryNavGroup.TopLevel
    );
    const inboxIndex = topLevel.findIndex(
      (destination) => destination.shellRouteId === ShellNavigationRouteId.Inbox
    );

    expect(topLevel.at(-1)).toBe(topLevel[inboxIndex + 1]);
    expect(topLevel[inboxIndex + 1]).toMatchObject({
      title: MY_ARTIFACTS_NAV_LABEL,
      shellRouteId: ShellNavigationRouteId.MyTasks,
      featureFlag: MY_ARTIFACTS_NAV_FLAG_KEY,
    });
  });
});

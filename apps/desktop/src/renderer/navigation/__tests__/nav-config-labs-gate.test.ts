import {
  SHELL_DESKTOP_LABS_NAV_GATE_KEY,
  SHELL_NAVIGATION_ITEMS,
  ShellNavigationGateKind,
  type ShellNavigationRouteId,
  ShellNavigationSurface,
} from "@repo/app/shared/lib/shell-navigation-contract";
import { describe, expect, it } from "vitest";
import { DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY } from "../../../shared/desktop-docs-help-flag";
import { DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY } from "../../../shared/feature-flags";
import {
  NAV_ENTRIES,
  NavSection,
  navItemsForSection,
  navSectionFor,
} from "../nav-config";
import { DESKTOP_SHELL_ROUTE_NAV_IDS, NavId } from "../route-table";
import {
  LabsPageOutcome,
  resolveLabsItemGate,
  resolveLabsPageOutcome,
} from "../use-nav-gates";

describe("ISS-5037 Labs container gate — nav model", () => {
  it("treats every DISPLAYED Labs id as gated, including FOCUS_MODE-folded pages", () => {
    const labsIds = navItemsForSection(NavSection.Labs).map(
      (entry) => entry.id
    );

    expect(labsIds.length).toBeGreaterThan(0);
    expect(labsIds).toContain(NavId.Insights);
    for (const id of labsIds) {
      expect(navSectionFor(id)).toBe(NavSection.Labs);
    }
  });

  it("stops rendering every Labs destination once the gate resolves closed", () => {
    for (const entry of navItemsForSection(NavSection.Labs)) {
      expect(
        resolveLabsPageOutcome({
          active: true,
          desktopFlagsResolved: true,
          labsNavOn: false,
          pageId: entry.id,
        })
      ).toBe(LabsPageOutcome.Redirect);
    }
  });

  it("drops a gated-off background mount rather than keeping a hidden copy alive", () => {
    expect(
      resolveLabsPageOutcome({
        active: false,
        desktopFlagsResolved: true,
        labsNavOn: false,
        pageId: NavId.Insights,
      })
    ).toBe(LabsPageOutcome.Unmount);
  });

  it("holds, rather than closing, while the flag snapshot has not landed", () => {
    expect(
      resolveLabsPageOutcome({
        active: true,
        desktopFlagsResolved: false,
        labsNavOn: false,
        pageId: NavId.Insights,
      })
    ).toBe(LabsPageOutcome.Hold);
  });

  it("renders a Labs destination normally once the gate is on", () => {
    for (const pageId of [NavId.Insights]) {
      expect(
        resolveLabsPageOutcome({
          active: true,
          desktopFlagsResolved: true,
          labsNavOn: true,
          pageId,
        })
      ).toBe(LabsPageOutcome.Render);
    }
  });

  it("never gates a non-Labs destination, gate off or on", () => {
    for (const pageId of [NavId.Sessions, NavId.Branches, NavId.Settings]) {
      for (const labsNavOn of [false, true]) {
        expect(
          resolveLabsPageOutcome({
            active: true,
            desktopFlagsResolved: true,
            labsNavOn,
            pageId,
          })
        ).toBe(LabsPageOutcome.Render);
      }
    }
  });

  it("keeps every rendered Desktop nav entry represented in the shared shell reachability map", () => {
    const mappedNavIds = new Set(
      Object.values(DESKTOP_SHELL_ROUTE_NAV_IDS).filter(isMappedNavId)
    );

    for (const entry of NAV_ENTRIES) {
      expect(mappedNavIds.has(entry.id)).toBe(true);
    }
  });

  it("declares the Desktop Labs container gate for every displayed Labs route", () => {
    const itemByRouteId = new Map(
      SHELL_NAVIGATION_ITEMS.filter((item) => item.routeId).map((item) => [
        item.routeId,
        item,
      ])
    );

    for (const entry of navItemsForSection(NavSection.Labs)) {
      const routeId = shellRouteIdForDesktopNavId(entry.id);
      if (routeId === null) {
        throw new Error(
          `Missing shell route id for Desktop nav id ${entry.id}`
        );
      }
      expect(
        itemByRouteId.get(routeId)?.gates?.[ShellNavigationSurface.Desktop]
      ).toContainEqual({
        kind: ShellNavigationGateKind.DesktopLabsContainer,
        key: SHELL_DESKTOP_LABS_NAV_GATE_KEY,
      });
    }
  });
});

function isMappedNavId(navId: NavId | null): navId is NavId {
  return navId !== null;
}

function shellRouteIdForDesktopNavId(
  navId: NavId
): ShellNavigationRouteId | null {
  const routeIds = Object.entries(DESKTOP_SHELL_ROUTE_NAV_IDS)
    .filter(([, mappedNavId]) => mappedNavId === navId)
    .map(([routeId]) => routeId);

  if (routeIds.length > 1) {
    throw new Error(
      `Multiple shell route ids mapped to Desktop nav id ${navId}`
    );
  }
  return (routeIds[0] as ShellNavigationRouteId | undefined) ?? null;
}

describe("ISS-9715 / ISS-9731 per-item Labs gates", () => {
  const PER_ITEM_SURFACES = [
    { pageId: NavId.Agents, key: DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY },
    { pageId: NavId.Help, key: DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY },
  ] as const;

  function gatesWithout(closed: string): Record<string, boolean> {
    const gates: Record<string, boolean> = {};
    for (const surface of PER_ITEM_SURFACES) {
      gates[surface.key] = surface.key !== closed;
    }
    return gates;
  }

  it("resolves a per-item gate for every declared surface", () => {
    for (const { pageId, key } of PER_ITEM_SURFACES) {
      expect(
        resolveLabsItemGate({ labsItemGates: gatesWithout(key), pageId })
      ).toBe(false);
    }
  });

  it("withdraws a per-item Labs destination whose own gate is off", () => {
    for (const { pageId, key } of PER_ITEM_SURFACES) {
      expect(
        resolveLabsPageOutcome({
          active: true,
          desktopFlagsResolved: true,
          labsItemOn: resolveLabsItemGate({
            labsItemGates: gatesWithout(key),
            pageId,
          }),
          labsNavOn: true,
          pageId,
        })
      ).toBe(LabsPageOutcome.Redirect);
    }
  });

  it("opens a per-item Labs destination once its gate and the container are on", () => {
    const allOpen = gatesWithout("none-of-them");
    for (const { pageId } of PER_ITEM_SURFACES) {
      expect(resolveLabsItemGate({ labsItemGates: allOpen, pageId })).toBe(
        true
      );
      expect(
        resolveLabsPageOutcome({
          active: true,
          desktopFlagsResolved: true,
          labsItemOn: resolveLabsItemGate({ labsItemGates: allOpen, pageId }),
          labsNavOn: true,
          pageId,
        })
      ).toBe(LabsPageOutcome.Render);
    }
  });

  it("treats a DECLARED gate with no resolved value as closed, never open", () => {
    for (const { pageId } of PER_ITEM_SURFACES) {
      expect(resolveLabsItemGate({ labsItemGates: {}, pageId })).toBe(false);
    }
  });

  it("answers a not-yet-rolled-out surface with Blank, which is NOT Unmount", () => {
    const outcome = resolveLabsPageOutcome({
      active: true,
      closedItemOutcome: LabsPageOutcome.Blank,
      desktopFlagsResolved: true,
      labsItemOn: false,
      labsNavOn: true,
      pageId: NavId.Help,
    });

    expect(outcome).toBe(LabsPageOutcome.Blank);
    expect(outcome).not.toBe(LabsPageOutcome.Unmount);
  });

  it("leaves container-gated-only Labs destinations open with every per-item gate off", () => {
    for (const pageId of [NavId.Insights]) {
      expect(resolveLabsItemGate({ labsItemGates: {}, pageId })).toBe(true);
    }
  });
});

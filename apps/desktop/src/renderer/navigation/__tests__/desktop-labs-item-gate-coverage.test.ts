import {
  SHELL_NAVIGATION_ITEMS,
  ShellNavigationGateKind,
  ShellNavigationSurface,
} from "@repo/app/shared/lib/shell-navigation-contract";
import { describe, expect, it } from "vitest";
import { DESKTOP_SHELL_ROUTE_NAV_IDS, type NavId } from "../route-table";
import { resolveLabsItemGate } from "../use-nav-gates";

function declaredDesktopItemGates(): { pageId: NavId; key: string }[] {
  const declared: { pageId: NavId; key: string }[] = [];
  for (const item of SHELL_NAVIGATION_ITEMS) {
    const gate = item.gates?.[ShellNavigationSurface.Desktop]?.find(
      (candidate) => candidate.kind === ShellNavigationGateKind.DesktopLabsItem
    );
    const pageId = item.routeId
      ? DESKTOP_SHELL_ROUTE_NAV_IDS[item.routeId]
      : null;
    if (gate?.key !== undefined && pageId !== null) {
      declared.push({ pageId, key: gate.key });
    }
  }
  return declared;
}

describe("desktop per-item Labs gate coverage (ISS-9731)", () => {
  it("declares gates for the Labs destinations that have one", () => {
    expect(declaredDesktopItemGates()).toHaveLength(3);
  });

  it("resolves every declared gate — closed when its key is closed", () => {
    for (const { pageId, key } of declaredDesktopItemGates()) {
      const labsItemGates = Object.fromEntries(
        declaredDesktopItemGates().map((gate) => [gate.key, gate.key !== key])
      );

      expect(resolveLabsItemGate({ labsItemGates, pageId })).toBe(false);
    }
  });

  it("resolves every declared gate — open when its key is open", () => {
    const labsItemGates = Object.fromEntries(
      declaredDesktopItemGates().map((gate) => [gate.key, true])
    );

    for (const { pageId } of declaredDesktopItemGates()) {
      expect(resolveLabsItemGate({ labsItemGates, pageId })).toBe(true);
    }
  });
});

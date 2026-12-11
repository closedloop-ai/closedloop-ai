// @vitest-environment jsdom
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { ShellNavigationRouteId } from "@repo/app/shared/lib/shell-navigation-contract";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { DESKTOP_LABS_NAV_FEATURE_FLAG_KEY } from "../../../shared/feature-flags-labs-detail";
import { DESKTOP_SHELL_ROUTE_NAV_IDS } from "../route-table";
import { useDesktopNavGates } from "../use-nav-gates";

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

describe("ISS-14869 — Desktop resolves the My Artifacts key, independent of Labs", () => {
  it("resolves the key open with Labs closed", () => {
    const gates = gatesWith([MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY]);

    expect(gates.labsNavOn).toBe(false);
    expect(gates.labsItemGates[MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY]).toBe(true);
  });

  it.each([[[]], [[DESKTOP_LABS_NAV_FEATURE_FLAG_KEY]]])(
    "resolves the key closed with it off (enabled: %j)",
    (enabled) => {
      expect(
        gatesWith(enabled).labsItemGates[MY_ARTIFACTS_NAV_FEATURE_FLAG_KEY]
      ).toBe(false);
    }
  );

  it("still mounts no My Artifacts destination", () => {
    expect(DESKTOP_SHELL_ROUTE_NAV_IDS[ShellNavigationRouteId.MyTasks]).toBe(
      null
    );
  });
});

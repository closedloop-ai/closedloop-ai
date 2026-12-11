import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY } from "../../../shared/feature-flags";
import { DESKTOP_LABS_NAV_FEATURE_FLAG_KEY } from "../../../shared/feature-flags-labs-detail";
import { NavSection, navItemsForSection, navSectionFor } from "../nav-config";
import { NavId } from "../route-table";
import {
  LabsPageOutcome,
  resolveLabsPageOutcome,
  useDesktopNavGates,
} from "../use-nav-gates";

type GateCombination = {
  labsNavOn: boolean;
  agentsFlagOn: boolean;
  visible: boolean;
};

const GATE_COMBINATIONS: readonly GateCombination[] = [
  { labsNavOn: false, agentsFlagOn: false, visible: false },
  { labsNavOn: false, agentsFlagOn: true, visible: true },
  { labsNavOn: true, agentsFlagOn: false, visible: false },
  { labsNavOn: true, agentsFlagOn: true, visible: true },
];

function flagWrapper(enabledFlags: readonly string[]) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
      >
        {children}
      </FeatureFlagAdapterProvider>
    );
  };
}

function enabledFlagsFor({ labsNavOn, agentsFlagOn }: GateCombination) {
  const flags: string[] = [];
  if (labsNavOn) {
    flags.push(DESKTOP_LABS_NAV_FEATURE_FLAG_KEY);
  }
  if (agentsFlagOn) {
    flags.push(DESKTOP_AGENTS_NAV_FEATURE_FLAG_KEY);
  }
  return flags;
}

describe("Agents nav placement", () => {
  it("displays Agents in Artifacts, never in Labs or the top-level group", () => {
    expect(navSectionFor(NavId.Agents)).toBe(NavSection.Artifacts);
    expect(navItemsForSection(NavSection.Artifacts).map((e) => e.id)).toContain(
      NavId.Agents
    );
    expect(navItemsForSection(NavSection.Labs).map((e) => e.id)).not.toContain(
      NavId.Agents
    );
    expect(navItemsForSection(NavSection.Main).map((e) => e.id)).not.toContain(
      NavId.Agents
    );
  });

  it("leaves the other focus pages out of Labs", () => {
    const mainIds = navItemsForSection(NavSection.Main).map((e) => e.id);
    expect(mainIds).toContain(NavId.Dashboard);
    expect(navSectionFor(NavId.Sessions)).toBe(NavSection.Artifacts);
    expect(navSectionFor(NavId.Branches)).toBe(NavSection.Artifacts);
  });
});

describe("Agents per-item gate — sidebar entry", () => {
  for (const combination of GATE_COMBINATIONS) {
    const { labsNavOn, agentsFlagOn, visible } = combination;
    it(`${visible ? "shows" : "hides"} the Agents nav entry with labsNav=${labsNavOn} agentsNav=${agentsFlagOn}`, () => {
      const { result } = renderHook(() => useDesktopNavGates(), {
        wrapper: flagWrapper(enabledFlagsFor(combination)),
      });

      expect(result.current.hiddenNavIds.includes(NavId.Agents)).toBe(!visible);
      expect(result.current.agentsFlagOn).toBe(agentsFlagOn);
      expect(result.current.labsNavOn).toBe(labsNavOn);
    });
  }

  it("never hides Sessions, whatever the Labs flags say", () => {
    for (const combination of GATE_COMBINATIONS) {
      const { result } = renderHook(() => useDesktopNavGates(), {
        wrapper: flagWrapper(enabledFlagsFor(combination)),
      });
      expect(result.current.hiddenNavIds).not.toContain(NavId.Sessions);
    }
  });
});

describe("Agents per-item gate — the #/agents destination", () => {
  for (const combination of GATE_COMBINATIONS) {
    const { labsNavOn, agentsFlagOn, visible } = combination;
    it(`${visible ? "renders" : "withholds"} #/agents with labsNav=${labsNavOn} agentsNav=${agentsFlagOn}`, () => {
      const outcome = resolveLabsPageOutcome({
        active: true,
        desktopFlagsResolved: true,
        labsItemOn: agentsFlagOn,
        labsNavOn,
        pageId: NavId.Agents,
      });

      expect(outcome).toBe(
        visible ? LabsPageOutcome.Render : LabsPageOutcome.Redirect
      );
    });
  }

  it("holds rather than closing while the flag snapshot has not landed", () => {
    expect(
      resolveLabsPageOutcome({
        active: true,
        desktopFlagsResolved: false,
        labsItemOn: false,
        labsNavOn: true,
        pageId: NavId.Agents,
      })
    ).toBe(LabsPageOutcome.Hold);
  });

  it("drops a gated-off background mount rather than keeping a hidden copy alive", () => {
    expect(
      resolveLabsPageOutcome({
        active: false,
        desktopFlagsResolved: true,
        labsItemOn: false,
        labsNavOn: true,
        pageId: NavId.Agents,
      })
    ).toBe(LabsPageOutcome.Unmount);
  });

  it("ignores a per-item gate on a destination outside Labs", () => {
    expect(
      resolveLabsPageOutcome({
        active: true,
        desktopFlagsResolved: true,
        labsItemOn: false,
        labsNavOn: false,
        pageId: NavId.Sessions,
      })
    ).toBe(LabsPageOutcome.Render);
  });

  it("renders Issues outside Labs with no per-item gate, whatever the container (ISS-14352)", () => {
    expect(
      resolveLabsPageOutcome({
        active: true,
        desktopFlagsResolved: true,
        labsItemOn: false,
        labsNavOn: true,
        pageId: NavId.Issues,
      })
    ).toBe(LabsPageOutcome.Render);
    expect(
      resolveLabsPageOutcome({
        active: true,
        desktopFlagsResolved: true,
        labsItemOn: true,
        labsNavOn: false,
        pageId: NavId.Issues,
      })
    ).toBe(LabsPageOutcome.Render);
  });

  it("defaults `labsItemOn` to open for the container-gated-only destinations", () => {
    expect(
      resolveLabsPageOutcome({
        active: true,
        desktopFlagsResolved: true,
        labsNavOn: true,
        pageId: NavId.Insights,
      })
    ).toBe(LabsPageOutcome.Render);
  });
});

import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONTEXTUAL_ROUTE_FAMILY_IDS,
  CONTEXTUAL_SURFACE_REGISTRY,
  ContextualRouteFamilyId,
  undecidedContextualFamilies,
} from "../complete-surface-contextual-registry";
import { SurfaceMastery } from "../complete-surface-registry";
import { ShellNavigationSurface } from "../shell-navigation-contract";
import {
  countOfMastery,
  exportedNames,
  hostPathsOfEntry,
  ownerOfEntry,
} from "./complete-surface-test-support";

const REPO_ROOT = path.join(process.cwd(), "..", "..");

const EXPECTED_MASTERY = {
  [ContextualRouteFamilyId.SessionDetail]: SurfaceMastery.Partial,
  [ContextualRouteFamilyId.BranchDetail]: SurfaceMastery.Partial,
  [ContextualRouteFamilyId.AgentDetail]: SurfaceMastery.Partial,
  [ContextualRouteFamilyId.PrdDetail]: SurfaceMastery.SingleHost,
  [ContextualRouteFamilyId.ImplementationPlanDetail]: SurfaceMastery.SingleHost,
  [ContextualRouteFamilyId.IssueDetail]: SurfaceMastery.SingleHost,
  [ContextualRouteFamilyId.DocumentDetail]: SurfaceMastery.SingleHost,
  [ContextualRouteFamilyId.Search]: SurfaceMastery.Partial,
  [ContextualRouteFamilyId.ProjectContext]: SurfaceMastery.Partial,
  [ContextualRouteFamilyId.TeamContext]: SurfaceMastery.Partial,
  [ContextualRouteFamilyId.UserContext]: SurfaceMastery.SingleHost,
  [ContextualRouteFamilyId.InShellNotFound]: SurfaceMastery.Undecided,
} as const satisfies Record<ContextualRouteFamilyId, SurfaceMastery>;

const EXPECTED_FAMILY_COUNT = 12;
const EXPECTED_IN_SCOPE = 11;
const EXPECTED_MASTERED = 0;
const EXPECTED_PARTIAL = 6;
const EXPECTED_SINGLE_HOST = 5;
const EXPECTED_UNDECIDED = 1;

describe("contextual surface registry", () => {
  it("classifies every family as the hand-written table says", () => {
    for (const [family, expected] of Object.entries(EXPECTED_MASTERY)) {
      expect(
        CONTEXTUAL_SURFACE_REGISTRY[family as ContextualRouteFamilyId].mastery,
        `family "${family}"`
      ).toBe(expected);
    }
  });

  it("covers exactly the registered family ids", () => {
    expect(Object.keys(CONTEXTUAL_SURFACE_REGISTRY)).toHaveLength(
      EXPECTED_FAMILY_COUNT
    );
    expect(Object.values(ContextualRouteFamilyId).sort()).toEqual(
      Object.keys(CONTEXTUAL_SURFACE_REGISTRY).sort()
    );
  });

  it("reports the classification totals ISS-9415 consumes", () => {
    expect(
      countOfMastery(
        Object.values(CONTEXTUAL_SURFACE_REGISTRY),
        SurfaceMastery.Mastered
      )
    ).toBe(EXPECTED_MASTERED);
    expect(
      countOfMastery(
        Object.values(CONTEXTUAL_SURFACE_REGISTRY),
        SurfaceMastery.Partial
      )
    ).toBe(EXPECTED_PARTIAL);
    expect(
      countOfMastery(
        Object.values(CONTEXTUAL_SURFACE_REGISTRY),
        SurfaceMastery.SingleHost
      )
    ).toBe(EXPECTED_SINGLE_HOST);
    expect(
      countOfMastery(
        Object.values(CONTEXTUAL_SURFACE_REGISTRY),
        SurfaceMastery.Undecided
      )
    ).toBe(EXPECTED_UNDECIDED);
    expect(
      CONTEXTUAL_ROUTE_FAMILY_IDS.length - undecidedContextualFamilies().length
    ).toBe(EXPECTED_IN_SCOPE);
  });

  it("escalates exactly the one family PRD-730 never ruled on", () => {
    expect([...undecidedContextualFamilies()].sort()).toEqual([
      ContextualRouteFamilyId.InShellNotFound,
    ]);
  });

  it("gives every partial family a non-empty gap", () => {
    for (const family of Object.values(ContextualRouteFamilyId)) {
      const entry = CONTEXTUAL_SURFACE_REGISTRY[family];
      if (entry.mastery !== SurfaceMastery.Partial) {
        continue;
      }
      expect(entry.gap.length, family).toBeGreaterThan(0);
    }
  });

  it("gives every undecided family a non-empty escalation", () => {
    for (const family of undecidedContextualFamilies()) {
      const entry = CONTEXTUAL_SURFACE_REGISTRY[family];
      if (entry.mastery !== SurfaceMastery.Undecided) {
        continue;
      }
      expect(entry.escalation.length, family).toBeGreaterThan(0);
    }
  });

  it("puts every single-host contextual family on web", () => {
    for (const family of Object.values(ContextualRouteFamilyId)) {
      const entry = CONTEXTUAL_SURFACE_REGISTRY[family];
      if (entry.mastery !== SurfaceMastery.SingleHost) {
        continue;
      }
      expect(entry.host, family).toBe(ShellNavigationSurface.Web);
    }
  });

  it("names an owner module that exists and exports that component", () => {
    for (const family of Object.values(ContextualRouteFamilyId)) {
      const owner = ownerOfEntry(CONTEXTUAL_SURFACE_REGISTRY[family]);
      if (owner === undefined) {
        continue;
      }
      const absolute = path.join(REPO_ROOT, owner.module);
      expect(existsSync(absolute), `${family}: ${owner.module}`).toBe(true);
      expect(exportedNames(absolute), `${family}: ${owner.module}`).toContain(
        owner.exportName
      );
    }
  });

  it("names host paths that exist on disk", () => {
    for (const family of Object.values(ContextualRouteFamilyId)) {
      for (const host of hostPathsOfEntry(
        CONTEXTUAL_SURFACE_REGISTRY[family]
      )) {
        expect(
          existsSync(path.join(REPO_ROOT, host)),
          `${family}: ${host}`
        ).toBe(true);
      }
    }
  });
});

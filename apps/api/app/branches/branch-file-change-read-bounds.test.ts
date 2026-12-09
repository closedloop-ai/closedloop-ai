import { GITHUB_COMPARE_FILE_LIMIT } from "@repo/github";
import { describe, expect, it } from "vitest";
import { branchAnalyticsSelect } from "./branch-analytics-select";
import {
  BRANCH_FILE_CHANGE_READ_BOUNDS,
  branchFileChangePersistenceCap,
  NARROWEST_BRANCH_FILE_CHANGE_READ_BOUND,
  narrowestReadBound,
} from "./branch-file-change-read-bounds";
import {
  branchArtifactSelectForOrganization,
  branchDetailArtifactSelectForOrganization,
} from "./branch-read-selects";

const ORGANIZATION_ID = "org-1";

describe("branch file-change read bounds", () => {
  it("names every completeness consumer and derives the strictest bound from them", () => {
    expect(BRANCH_FILE_CHANGE_READ_BOUNDS).toEqual({
      branchAnalytics: 500,
    });
    expect(NARROWEST_BRANCH_FILE_CHANGE_READ_BOUND).toBe(500);
  });

  it("takes the NARROWEST of unequal bounds, not the widest", () => {
    expect(narrowestReadBound({ detail: 200, analytics: 500 })).toBe(200);
    expect(narrowestReadBound({ detail: 500, analytics: 200 })).toBe(200);
  });

  it("refuses an empty bound registry rather than reporting no bound at all", () => {
    expect(() => narrowestReadBound({})).toThrow(
      "Branch file-change bounds cannot be empty"
    );
  });

  it("returns a cap below the narrowest read bound unchanged", () => {
    expect(branchFileChangePersistenceCap(300)).toBe(300);
  });

  it("accepts a cap sitting exactly at the narrowest read bound", () => {
    expect(branchFileChangePersistenceCap(500)).toBe(500);
  });

  it("refuses a cap one row past the strictest completeness bound, naming both", () => {
    expect(() => branchFileChangePersistenceCap(501)).toThrow(
      "Branch file-change persistence cap 501 exceeds the strictest completeness bound (500 rows)"
    );
  });

  it.each([
    ["zero, which an empty-string parse silently produces", 0],
    ["negative", -1],
    ["fractional", 1.5],
    ["not a number", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["past the safe-integer range", Number.MAX_SAFE_INTEGER + 1],
  ])("refuses a %s cap before comparing it to any bound", (_label, cap) => {
    expect(() => branchFileChangePersistenceCap(cap)).toThrow(
      "must be a positive safe integer"
    );
  });

  it("loads no per-file rows on any branch select", () => {
    expect(
      branchArtifactSelectForOrganization(ORGANIZATION_ID).branch.select
    ).not.toHaveProperty("fileChanges");
    expect(
      branchDetailArtifactSelectForOrganization(ORGANIZATION_ID).branch.select
    ).not.toHaveProperty("fileChanges");
    expect(branchAnalyticsSelect.branch.select).not.toHaveProperty(
      "fileChanges"
    );
  });

  it("caps persistence below the completeness bound, so no complete cache reads as truncated", () => {
    expect(
      branchFileChangePersistenceCap(GITHUB_COMPARE_FILE_LIMIT)
    ).toBeLessThan(BRANCH_FILE_CHANGE_READ_BOUNDS.branchAnalytics);
  });
});

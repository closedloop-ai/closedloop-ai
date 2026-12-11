import { describe, expect, it } from "vitest";
import {
  COMPLETE_SURFACE_STATES,
  CompleteSurfaceState,
  DISTINCT_EMPTY_STATES,
  HOST_BOUNDARY_SEAMS,
  HostBoundarySeam,
  isHostBoundarySeam,
  isSurfaceOwnedConcern,
  NON_POPULATION_STATES,
  SURFACE_OWNED_CONCERNS,
  SurfaceOwnedConcern,
} from "../complete-surface-contract";

const EXPECTED_STATES = [
  "loading",
  "filtered-empty",
  "genuine-empty",
  "partial",
  "unavailable",
  "error",
  "ready",
];

const EXPECTED_SEAMS = [
  "transport",
  "auth",
  "routing",
  "feature-assignment",
  "local-runtime-capability",
];

const EXPECTED_CONCERNS = [
  "hierarchy",
  "toolbar",
  "metrics",
  "filters",
  "sorting",
  "grouping",
  "pagination",
  "responsive-presentation",
  "state-selection",
];

describe("complete-surface state machine", () => {
  it("keeps all seven truth states distinct", () => {
    expect([...COMPLETE_SURFACE_STATES]).toEqual(EXPECTED_STATES);
    expect(new Set(COMPLETE_SURFACE_STATES).size).toBe(EXPECTED_STATES.length);
  });

  it("separates filtered-empty from genuine-empty", () => {
    expect(CompleteSurfaceState.FilteredEmpty).not.toBe(
      CompleteSurfaceState.GenuineEmpty
    );
    expect([...DISTINCT_EMPTY_STATES]).toEqual([
      "filtered-empty",
      "genuine-empty",
    ]);
  });

  it("keeps the three non-population states out of the empty states", () => {
    expect([...NON_POPULATION_STATES]).toEqual([
      "loading",
      "unavailable",
      "error",
    ]);
    for (const state of NON_POPULATION_STATES) {
      expect(DISTINCT_EMPTY_STATES).not.toContain(state);
      expect(state).not.toBe(CompleteSurfaceState.Ready);
    }
  });
});

describe("host boundary seams", () => {
  it("names exactly the five seams a host may own", () => {
    expect([...HOST_BOUNDARY_SEAMS]).toEqual(EXPECTED_SEAMS);
  });

  it("shares no member with the surface-owned concerns", () => {
    for (const seam of HOST_BOUNDARY_SEAMS) {
      expect(SURFACE_OWNED_CONCERNS, seam).not.toContain(seam);
    }
    for (const concern of SURFACE_OWNED_CONCERNS) {
      expect(HOST_BOUNDARY_SEAMS, concern).not.toContain(concern);
    }
  });

  it("classifies a known seam and a known surface concern", () => {
    expect(isHostBoundarySeam(HostBoundarySeam.Transport)).toBe(true);
    expect(isHostBoundarySeam(SurfaceOwnedConcern.Pagination)).toBe(false);
    expect(isSurfaceOwnedConcern(SurfaceOwnedConcern.Toolbar)).toBe(true);
    expect(isSurfaceOwnedConcern(HostBoundarySeam.Auth)).toBe(false);
  });

  it("rejects a value that is neither", () => {
    expect(isHostBoundarySeam("colour-scheme")).toBe(false);
    expect(isSurfaceOwnedConcern("colour-scheme")).toBe(false);
  });
});

describe("surface-owned concerns", () => {
  it("names exactly the concerns a complete surface owns", () => {
    expect([...SURFACE_OWNED_CONCERNS]).toEqual(EXPECTED_CONCERNS);
  });
});

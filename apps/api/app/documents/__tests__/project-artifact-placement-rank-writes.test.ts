import { describe, expect, it } from "vitest";
import { neighborhoodKey } from "@/app/documents/project-artifact-placement-helpers";
import { placementRankWrites } from "@/app/documents/project-artifact-placement-rank-writes";
import type { PlacementState } from "@/app/documents/project-artifact-placement-service-support";

const PROJECT_ID = "00000000-0000-4000-8000-000000000001";
const ROOTS = neighborhoodKey(PROJECT_ID, null);
const CREATED_AT = new Date("2026-11-01T00:00:00.000Z");

function rootState(ranks: Record<string, number | null>): PlacementState {
  const artifacts = Object.entries(ranks).map(([id, sortOrder]) => ({
    id,
    projectId: PROJECT_ID,
    sortOrder,
    createdAt: CREATED_AT,
  }));
  return {
    artifacts,
    artifactsById: new Map(artifacts.map((row) => [row.id, row])),
    canonicalParents: new Map(),
    allParentIds: new Map(),
    incomingProduces: new Map(),
    parentProjectIds: new Map(),
    childrenByParent: new Map(),
    projectVersions: {},
  };
}

function writes(
  ranks: Record<string, number | null>,
  order: string[],
  sources: string[]
) {
  return Object.fromEntries(
    placementRankWrites(
      rootState(ranks),
      new Map([[ROOTS, order]]),
      sources
    ).map(({ artifactId, sortOrder }) => [artifactId, sortOrder])
  );
}

describe("placementRankWrites", () => {
  it("writes nothing for a neighborhood the sources only left", () => {
    expect(writes({ a: 3000, b: 6000 }, ["a", "b"], ["x"])).toEqual({});
  });

  it("ranks a run placed first below its successor", () => {
    expect(
      writes({ a: 3000, b: 6000, x: 9000 }, ["x", "a", "b"], ["x"])
    ).toEqual({ x: 2000 });
  });

  it("spreads a multi-artifact run across the gap between its neighbours", () => {
    expect(
      writes({ a: 0, b: 900, x: 5, y: 6 }, ["a", "x", "y", "b"], ["x", "y"])
    ).toEqual({ x: 300, y: 600 });
  });

  it("ranks a run placed first below a successor at 0 without renumbering", () => {
    expect(writes({ a: 0, b: 1000, x: 9000 }, ["x", "a", "b"], ["x"])).toEqual({
      x: -1000,
    });
  });

  it("renumbers when a run placed first would leave the integer column's range", () => {
    expect(writes({ a: -2_147_483_000, x: 5 }, ["x", "a"], ["x"])).toEqual({
      x: 0,
      a: 1000,
    });
  });

  it("renumbers when the run would land after an unranked row", () => {
    expect(writes({ a: 0, b: null, x: 5 }, ["a", "b", "x"], ["x"])).toEqual({
      b: 1000,
      x: 2000,
    });
  });

  it("renumbers when the run would leave the integer column's range", () => {
    expect(
      writes({ a: 0, b: 2_147_483_000, x: 5 }, ["a", "b", "x"], ["x"])
    ).toEqual({ b: 1000, x: 2000 });
  });
});

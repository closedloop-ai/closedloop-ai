import { describe, expect, it } from "vitest";
import { rosterCoverage, rosterMember } from "../facet-list-field";
import { RememberedUniverseStatus } from "../remembered-view-field";
import { rosterUniverse } from "../roster-universe";

type Rosters = { owners: string[]; projects: string[]; tags: string[] };

describe("rosterUniverse (R5)", () => {
  it("is pending until every needed roster loads, covering only the loaded ones", () => {
    const universe = rosterUniverse<Rosters>([
      { facet: "tags", ids: ["a"], needed: true },
      { facet: "owners", ids: undefined, needed: true },
      { facet: "projects", ids: ["p"], needed: false },
    ]);

    expect(universe?.status).toBe(RememberedUniverseStatus.Pending);
    expect([...(universe?.members ?? [])]).toEqual([
      rosterCoverage<Rosters>("tags"),
      rosterMember<Rosters>("tags", "a"),
    ]);
  });
});

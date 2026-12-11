import { describe, expect, it } from "vitest";
import {
  rosterCoverage,
  rosterMember,
} from "../../../shared/remembered-view/facet-list-field";
import {
  type BranchFilters,
  BranchPullRequestPresence,
  BranchRowStatus,
  DEFAULT_BRANCH_FILTERS,
} from "../branch-row";
import { BRANCHES_FILTERS_FIELD } from "../branches-remembered-filters";

describe("BRANCHES_FILTERS_FIELD (PLN-2273 Step 7)", () => {
  it("reads back a stored selection without the retired Collaborators facet (ISS-13964)", () => {
    expect(
      BRANCHES_FILTERS_FIELD.parse({
        collaborators: ["user:sam"],
        owners: ["user:alex"],
        statuses: [BranchRowStatus.Open],
      })
    ).toEqual({
      ...DEFAULT_BRANCH_FILTERS,
      owners: ["user:alex"],
      statuses: [BranchRowStatus.Open],
    });
  });

  it("drops a value a closed facet no longer offers and keeps the rest (AC-004)", () => {
    expect(
      BRANCHES_FILTERS_FIELD.parse({
        pullRequests: ["retired", BranchPullRequestPresence.Linked],
        repos: ["acme/web"],
        statuses: ["retired", BranchRowStatus.Merged],
      })
    ).toEqual({
      ...DEFAULT_BRANCH_FILTERS,
      pullRequests: [BranchPullRequestPresence.Linked],
      repos: ["acme/web"],
      statuses: [BranchRowStatus.Merged],
    });
  });

  it("stops narrowing by a tag the complete tag list no longer has", () => {
    const stored = { ...DEFAULT_BRANCH_FILTERS, tags: ["tag-gone"] };
    const complete = new Set([
      rosterCoverage<BranchFilters>("tags"),
      rosterMember<BranchFilters>("tags", "tag-kept"),
    ]);

    expect(BRANCHES_FILTERS_FIELD.fitUniverse?.(stored, complete)).toBe(
      DEFAULT_BRANCH_FILTERS
    );
    expect(BRANCHES_FILTERS_FIELD.fitUniverse?.(stored, new Set())).toBe(
      stored
    );
  });
});

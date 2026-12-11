import {
  type BranchFilters,
  type BranchRow,
  BranchRowStatus,
  DEFAULT_BRANCH_FILTERS,
  filterBranchRows,
} from "@repo/app/branches/lib/branch-row";
import { describe, expect, it } from "vitest";
import { branchRow } from "./branch-row-fixture";

const NOW = Date.parse("2026-09-25T00:00:00.000Z");

const CORPUS: BranchRow[] = [
  branchRow({
    id: "b1",
    owner: "Avery",
    ownerKey: "closedloop:u-avery",
    repo: "acme/web",
  }),
  branchRow({
    id: "b2",
    owner: "Avery",
    ownerKey: "closedloop:u-avery",
    repo: "acme/web",
  }),
  branchRow({
    id: "b3",
    owner: "Briar",
    ownerKey: "closedloop:u-briar",
    repo: "acme/web",
  }),
  branchRow({
    id: "b4",
    owner: "Avery",
    ownerKey: "closedloop:u-avery",
    repo: "acme/api",
  }),
  branchRow({
    id: "b5",
    owner: "Briar",
    ownerKey: "closedloop:u-briar",
    repo: "acme/api",
    status: BranchRowStatus.Merged,
  }),
  branchRow({
    id: "b6",
    owner: "Avery",
    ownerKey: "closedloop:u-avery",
    repo: "acme/web",
    status: BranchRowStatus.Merged,
  }),
];

const MODES = [
  {
    approved: true,
    name: "approved",
    ownerFacet: "closedloop:u-avery",
    repoFacet: "acme/web",
  },
  {
    approved: false,
    name: "legacy",
    ownerFacet: "Avery",
    repoFacet: "web",
  },
] as const;

function withFacets(overrides: Partial<BranchFilters>): BranchFilters {
  return { ...DEFAULT_BRANCH_FILTERS, ...overrides };
}

describe.each(MODES)(
  "ISS-4503 invariant ($name arm): narrowing a filter never increases an included count",
  ({ approved, ownerFacet, repoFacet }) => {
    function countMatching(filters: BranchFilters): number {
      return filterBranchRows(CORPUS, filters, { approved, now: NOW }).length;
    }

    function chain() {
      return {
        byStatus: countMatching(
          withFacets({ statuses: [BranchRowStatus.Open] })
        ),
        byStatusAndRepo: countMatching(
          withFacets({ repos: [repoFacet], statuses: [BranchRowStatus.Open] })
        ),
        byStatusRepoAndOwner: countMatching(
          withFacets({
            owners: [ownerFacet],
            repos: [repoFacet],
            statuses: [BranchRowStatus.Open],
          })
        ),
        unfiltered: countMatching(DEFAULT_BRANCH_FILTERS),
      };
    }

    it("never grows the cohort as facets are added one at a time", () => {
      const { unfiltered, byStatus, byStatusAndRepo, byStatusRepoAndOwner } =
        chain();

      expect(unfiltered).toBe(6);
      expect(byStatus).toBe(4);
      expect(byStatusAndRepo).toBe(3);
      expect(byStatusRepoAndOwner).toBe(2);

      expect(byStatus).toBeLessThanOrEqual(unfiltered);
      expect(byStatusAndRepo).toBeLessThanOrEqual(byStatus);
      expect(byStatusRepoAndOwner).toBeLessThanOrEqual(byStatusAndRepo);
    });

    it("makes every step of that chain a real narrowing, not a no-op", () => {
      const { unfiltered, byStatus, byStatusAndRepo, byStatusRepoAndOwner } =
        chain();

      expect(byStatus).toBeLessThan(unfiltered);
      expect(byStatusAndRepo).toBeLessThan(byStatus);
      expect(byStatusRepoAndOwner).toBeLessThan(byStatusAndRepo);
    });

    it("never grows the cohort when a value is dropped from an active facet", () => {
      const bothStatuses = countMatching(
        withFacets({ statuses: [BranchRowStatus.Open, BranchRowStatus.Merged] })
      );
      const oneStatus = countMatching(
        withFacets({ statuses: [BranchRowStatus.Open] })
      );

      expect(bothStatuses).toBe(6);
      expect(oneStatus).toBe(4);
      expect(oneStatus).toBeLessThanOrEqual(bothStatuses);
    });

    it("returns an empty cohort rather than the whole one for a facet nothing matches", () => {
      const unmatched = countMatching(withFacets({ repos: ["nothing-here"] }));

      expect(unmatched).toBe(0);
      expect(unmatched).toBeLessThanOrEqual(
        countMatching(DEFAULT_BRANCH_FILTERS)
      );
    });

    it("reads the identity its own arm selects on, not the other arm's", () => {
      const otherMode = MODES.find((mode) => mode.approved !== approved);
      expect(otherMode).toBeDefined();

      expect(countMatching(withFacets({ repos: [otherMode!.repoFacet] }))).toBe(
        0
      );
      expect(
        countMatching(withFacets({ owners: [otherMode!.ownerFacet] }))
      ).toBe(0);
    });
  }
);

import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { describe, expect, it } from "vitest";
import {
  accumulateFleet,
  type EligibilityRow,
  emptyTally,
  readPages,
  reportTally,
  tallyRow,
} from "../iss13301-eligible-population-tally";

const ORG_A = "org-a";
const ORG_B = "org-b";

function row(overrides: Partial<EligibilityRow> = {}): EligibilityRow {
  return {
    branchName: "feature/x",
    branchParticipation: BranchParticipationKind.Wrote,
    metadata: null,
    organizationId: ORG_A,
    repositoryFullName: "acme/app",
    sourceId: "session-1",
    sourceOrganizationId: ORG_A,
    targetOrganizationId: ORG_A,
    ...overrides,
  };
}

function tallied(...rows: EligibilityRow[]) {
  const tally = emptyTally();
  for (const entry of rows) {
    tallyRow(tally, entry);
  }
  return tally;
}

describe("tallyRow deriver reachability", () => {
  it("keeps a link whose branch has no repository out of every participation count", () => {
    const tally = tallied(
      row({ repositoryFullName: null, sourceId: "orphan" }),
      row({ sourceId: "reachable" })
    );
    expect(tally.links).toBe(2);
    expect(tally.outsideDeriver).toBe(1);
    expect(tally.wrote).toBe(1);
    expect([...tally.sessionsWrote]).toEqual(["reachable"]);
  });

  it("keeps a link whose branch has no head ref out of sessionsWrote", () => {
    const tally = tallied(row({ branchName: null }), row({ sourceId: "ok" }));
    expect(tally.outsideDeriver).toBe(1);
    expect([...tally.sessionsWrote]).toEqual(["ok"]);
  });

  it("treats a blank repository like the deriver's truthiness check does", () => {
    const tally = tallied(row({ repositoryFullName: "" }));
    expect(tally.outsideDeriver).toBe(1);
    expect(tally.wrote).toBe(0);
  });

  it("excludes a link whose source session sits in another organization", () => {
    const tally = tallied(
      row({ sourceOrganizationId: ORG_B, sourceId: "cross-source" }),
      row({ sourceId: "same-org" })
    );
    expect(tally.outsideDeriver).toBe(1);
    expect([...tally.sessionsWrote]).toEqual(["same-org"]);
  });

  it("excludes a link whose target branch sits in another organization", () => {
    const tally = tallied(
      row({ targetOrganizationId: ORG_B, sourceId: "cross-target" }),
      row({ sourceId: "same-org" })
    );
    expect(tally.outsideDeriver).toBe(1);
    expect([...tally.sessionsWrote]).toEqual(["same-org"]);
  });
});

describe("tallyRow column versus metadata", () => {
  it("credits a metadata hit to recoveredFromMetadata when the column holds an unrecognized value", () => {
    const tally = tallied(
      row({
        branchParticipation: "authored",
        metadata: { branchParticipation: BranchParticipationKind.Wrote },
      })
    );
    expect(tally.statedByColumn).toBe(0);
    expect(tally.columnUnstated).toBe(1);
    expect(tally.recoveredFromMetadata).toBe(1);
    expect(tally.wrote).toBe(1);
  });

  it("counts a recognized column value as stated and not recovered, beside an unstated row", () => {
    const tally = tallied(
      row({ sourceId: "col" }),
      row({
        branchParticipation: null,
        metadata: { branchParticipation: BranchParticipationKind.Reviewed },
        sourceId: "meta",
      })
    );
    expect(tally.statedByColumn).toBe(1);
    expect(tally.columnUnstated).toBe(1);
    expect(tally.recoveredFromMetadata).toBe(1);
    expect(tally.wrote).toBe(1);
    expect(tally.reviewed).toBe(1);
  });

  it("counts a blank column with no metadata as stating nothing", () => {
    const tally = tallied(row({ branchParticipation: "" }));
    expect(tally.statesNothing).toBe(1);
    expect(tally.sessionsEligible.size).toBe(0);
  });
});

describe("fleet accumulation and report", () => {
  it("unions sessions across organizations and reports counts, not sets", () => {
    const a = tallied(row({ sourceId: "shared" }));
    const b = tallied(
      row({
        organizationId: ORG_B,
        sourceId: "shared",
        sourceOrganizationId: ORG_B,
        targetOrganizationId: ORG_B,
      })
    );
    const fleet = emptyTally();
    accumulateFleet(fleet, a);
    accumulateFleet(fleet, b);
    const report = reportTally(fleet);
    expect(report.links).toBe(2);
    expect(report.sessionsWrote).toBe(1);
  });
});

describe("readPages", () => {
  const ids = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: `id-${String(index).padStart(3, "0")}`,
    }));

  function fetcher(population: { id: string }[]) {
    return (after: string | null, take: number) => {
      const start =
        after === null ? 0 : population.findIndex((r) => r.id === after) + 1;
      return Promise.resolve(population.slice(start, start + take));
    };
  }

  it("reports truncated with the last id read when --max stops short of the population", async () => {
    const seen: string[] = [];
    const result = await readPages(fetcher(ids(10)), (r) => seen.push(r.id), {
      max: 4,
      page: 3,
    });
    expect(seen).toHaveLength(4);
    expect(result).toEqual({ lastId: "id-003", seen: 4, truncated: true });
  });

  it("is not truncated when the population ends exactly at --max", async () => {
    const result = await readPages(fetcher(ids(4)), () => undefined, {
      max: 4,
      page: 3,
    });
    expect(result).toEqual({ lastId: "id-003", seen: 4, truncated: false });
  });

  it("is not truncated when the population is smaller than --max", async () => {
    const result = await readPages(fetcher(ids(2)), () => undefined, {
      max: 100,
      page: 3,
    });
    expect(result).toEqual({ lastId: "id-001", seen: 2, truncated: false });
  });

  it("handles an empty population", async () => {
    const result = await readPages(fetcher([]), () => undefined, {
      max: 5,
      page: 3,
    });
    expect(result).toEqual({ lastId: null, seen: 0, truncated: false });
  });
});

describe("sessionsOnlyViaMetadata", () => {
  it("counts only sessions with no column-stated eligible link", () => {
    const report = reportTally(
      tallied(
        row({ sourceId: "both" }),
        row({
          branchParticipation: null,
          metadata: { branchParticipation: BranchParticipationKind.Wrote },
          sourceId: "both",
        }),
        row({
          branchParticipation: null,
          metadata: { branchParticipation: BranchParticipationKind.Wrote },
          sourceId: "metadata-only",
        })
      )
    );
    expect(report.sessionsEligible).toBe(2);
    expect(report.sessionsEligibleByColumn).toBe(1);
    expect(report.sessionsOnlyViaMetadata).toBe(1);
  });
});

import {
  DEFAULT_BRANCH_STATUS_ORDERING,
  ROOT_FIRST_BRANCH_STATUS_ORDERING,
} from "@repo/api/src/types/branch-status-order";
import { Priority } from "@repo/api/src/types/common";
import { branchRow as row } from "@repo/app/branches/lib/__tests__/branch-row-fixture";
import { describe, expect, it } from "vitest";
import { type BranchRow, BranchRowStatus, RENDER_MISSING } from "../branch-row";
import {
  BranchSortDir,
  BranchSortKey,
  sortBranchRows,
} from "../branch-sort-group";

describe("sortBranchRows", () => {
  it("sorts by name ascending and descending", () => {
    const rows = [
      row({ id: "c", branchName: "c" }),
      row({ id: "a", branchName: "a" }),
      row({ id: "b", branchName: "b" }),
    ];
    expect(
      sortBranchRows(rows, BranchSortKey.Name, BranchSortDir.Asc).map(
        (r) => r.id
      )
    ).toEqual(["a", "b", "c"]);
    expect(
      sortBranchRows(rows, BranchSortKey.Name, BranchSortDir.Desc).map(
        (r) => r.id
      )
    ).toEqual(["c", "b", "a"]);
  });

  it("sorts by changes (additions+deletions) and sessions", () => {
    const rows = [
      row({ id: "small", additions: 1, deletions: 1, sessionCount: 5 }),
      row({ id: "big", additions: 100, deletions: 50, sessionCount: 1 }),
    ];
    expect(
      sortBranchRows(rows, BranchSortKey.Changes, BranchSortDir.Desc).map(
        (r) => r.id
      )
    ).toEqual(["big", "small"]);
    expect(
      sortBranchRows(rows, BranchSortKey.Sessions, BranchSortDir.Desc).map(
        (r) => r.id
      )
    ).toEqual(["small", "big"]);
  });

  it("sorts by lastActivity by instant — desc newest-first, asc oldest-first, mixed formats", () => {
    const rows = [
      row({ id: "old", lastActivityAt: "2026-06-10 00:00:00" }),
      row({ id: "new", lastActivityAt: "2026-06-18T00:00:00.000Z" }),
      row({ id: "mid", lastActivityAt: "2026-06-14T00:00:00.000Z" }),
    ];
    expect(
      sortBranchRows(rows, BranchSortKey.LastActivity, BranchSortDir.Desc).map(
        (r) => r.id
      )
    ).toEqual(["new", "mid", "old"]);
    expect(
      sortBranchRows(rows, BranchSortKey.LastActivity, BranchSortDir.Asc).map(
        (r) => r.id
      )
    ).toEqual(["old", "mid", "new"]);
  });
});

describe("sortBranchRows — complete approved and legacy ordering", () => {
  it("sorts owner, repository, status, and pull-request values", () => {
    const rows = [
      row({
        id: "z",
        owner: "Zed",
        repo: "org/zeta",
        status: BranchRowStatus.Review,
        prRepo: "org/zeta",
        prNumber: 2,
      }),
      row({
        id: "a2",
        owner: "Ada",
        repo: "org/alpha",
        status: BranchRowStatus.Open,
        prRepo: "org/alpha",
        prNumber: 20,
      }),
      row({
        id: "a1",
        owner: "Bob",
        repo: "org/beta",
        status: BranchRowStatus.Merged,
        prRepo: "org/alpha",
        prNumber: 3,
      }),
    ];

    expect(
      ids(sortBranchRows(rows, BranchSortKey.Owner, BranchSortDir.Asc))
    ).toEqual(["a2", "a1", "z"]);
    expect(
      ids(sortBranchRows(rows, BranchSortKey.Repo, BranchSortDir.Desc))
    ).toEqual(["z", "a1", "a2"]);
    expect(
      ids(sortBranchRows(rows, BranchSortKey.Status, BranchSortDir.Asc))
    ).toEqual(["a1", "a2", "z"]);
    expect(
      ids(sortBranchRows(rows, BranchSortKey.PullRequest, BranchSortDir.Asc))
    ).toEqual(["a1", "a2", "z"]);
  });

  it("keeps unavailable values last in either direction", () => {
    const missing = row({
      id: "missing",
      repo: RENDER_MISSING,
      additions: null,
      deletions: null,
      prRepo: null,
      prNumber: null,
      lastActivityAt: "not-a-date",
    });
    const available = row({
      id: "available",
      repo: "org/repo",
      additions: 0,
      deletions: null,
      prRepo: "org/repo",
      prNumber: 0,
      lastActivityAt: "2026-08-20T00:00:00Z",
    });
    for (const key of [
      BranchSortKey.Changes,
      BranchSortKey.PullRequest,
      BranchSortKey.LastActivity,
      BranchSortKey.Repo,
    ]) {
      expect(
        ids(sortBranchRows([missing, available], key, BranchSortDir.Asc))
      ).toEqual(["available", "missing"]);
      expect(
        ids(sortBranchRows([missing, available], key, BranchSortDir.Desc))
      ).toEqual(["available", "missing"]);
    }
  });

  it("parks a priority this build does not know in the unset row's slot, on both arms", () => {
    const rows = [
      row({ id: "unknown", priority: "CRITICAL" as Priority }),
      row({ id: "high", priority: Priority.High }),
      row({ id: "unset", priority: null }),
      row({ id: "low", priority: Priority.Low }),
    ];
    expect(
      ids(sortBranchRows(rows, BranchSortKey.Priority, BranchSortDir.Asc))
    ).toEqual(["low", "high", "unknown", "unset"]);
    expect(
      ids(sortBranchRows(rows, BranchSortKey.Priority, BranchSortDir.Desc))
    ).toEqual(["high", "low", "unknown", "unset"]);
    const legacyAsc = ids(
      sortBranchRows(rows, BranchSortKey.Priority, BranchSortDir.Asc, false)
    );
    expect(legacyAsc.slice(0, 2)).toEqual(["low", "high"]);
    expect(legacyAsc.slice(2)).toContain("unknown");
    expect(legacyAsc.slice(2)).toContain("unset");
    const legacyDesc = ids(
      sortBranchRows(rows, BranchSortKey.Priority, BranchSortDir.Desc, false)
    );
    expect(legacyDesc.slice(2)).toEqual(["high", "low"]);
    expect(legacyDesc.slice(0, 2)).toContain("unknown");
    expect(legacyDesc.slice(0, 2)).toContain("unset");
  });

  it("uses canonical identity and then id to break equal-value ties", () => {
    const rows = [
      row({ id: "z", branchName: "same", canonicalIdentity: "one" }),
      row({ id: "a", branchName: "same", canonicalIdentity: "two" }),
      row({ id: "b", branchName: "same" }),
    ];
    expect(
      ids(sortBranchRows(rows, BranchSortKey.Name, BranchSortDir.Asc))
    ).toEqual(["b", "z", "a"]);
  });

  it("pins the legacy comparator for every legacy sort key", () => {
    const early = row({
      id: "early",
      branchName: "a",
      repo: "org/a",
      owner: "Ada",
      status: BranchRowStatus.Open,
      additions: null,
      deletions: 1,
      sessionCount: 1,
      lastActivityAt: "invalid",
      priority: Priority.Low,
    });
    const late = row({
      id: "late",
      branchName: "z",
      repo: "org/z",
      owner: "Zed",
      status: BranchRowStatus.Review,
      additions: 2,
      deletions: null,
      sessionCount: 2,
      lastActivityAt: "2026-08-20T00:00:00Z",
      priority: Priority.High,
    });
    const ascendingFirstByKey: Record<BranchSortKey, string> = {
      [BranchSortKey.Name]: "early",
      [BranchSortKey.Repo]: "early",
      [BranchSortKey.Owner]: "early",
      [BranchSortKey.Status]: "early",
      [BranchSortKey.Changes]: "early",
      [BranchSortKey.LastActivity]: "early",
      [BranchSortKey.Sessions]: "early",
      [BranchSortKey.PullRequest]: "early",
      [BranchSortKey.Priority]: "early",
    };
    for (const key of Object.values(BranchSortKey)) {
      const ascendingFirst = ascendingFirstByKey[key];
      const descendingFirst = ascendingFirst === "early" ? "late" : "early";
      expect(
        ids(sortBranchRows([late, early], key, BranchSortDir.Asc, false)),
        key
      ).toEqual([ascendingFirst, descendingFirst]);
      expect(
        ids(sortBranchRows([early, late], key, BranchSortDir.Desc, false)),
        key
      ).toEqual([descendingFirst, ascendingFirst]);
    }
  });
});

describe("sortBranchRows — resolved status ordering (ISS-9437)", () => {
  const UNRANKED = "not-a-branch-status" as BranchRowStatus;

  const statusRows = () => [
    row({ id: "closed", status: BranchRowStatus.Closed }),
    row({ id: "open", status: BranchRowStatus.Open }),
    row({ id: "draft", status: BranchRowStatus.Draft }),
    row({ id: "merged", status: BranchRowStatus.Merged }),
    row({ id: "blocked", status: BranchRowStatus.Blocked }),
    row({ id: "review", status: BranchRowStatus.Review }),
    row({ id: "unranked", status: UNRANKED }),
  ];

  const LABEL_ASCENDING = [
    "closed",
    "merged",
    "draft",
    "blocked",
    "open",
    "review",
  ];

  it.each([
    ["default", DEFAULT_BRANCH_STATUS_ORDERING],
    ["root-first", ROOT_FIRST_BRANCH_STATUS_ORDERING],
  ])("sorts by visible label under the %s ordering", (_name, ordering) => {
    expect(
      ids(
        sortBranchRows(
          statusRows(),
          BranchSortKey.Status,
          BranchSortDir.Asc,
          true,
          ordering
        )
      )
    ).toEqual([...LABEL_ASCENDING, "unranked"]);
    expect(
      ids(
        sortBranchRows(
          statusRows(),
          BranchSortKey.Status,
          BranchSortDir.Desc,
          true,
          ordering
        )
      )
    ).toEqual([...LABEL_ASCENDING].reverse().concat("unranked"));
  });

  it("threads the ordering into the legacy arm too", () => {
    expect(
      ids(
        sortBranchRows(
          statusRows(),
          BranchSortKey.Status,
          BranchSortDir.Desc,
          false,
          ROOT_FIRST_BRANCH_STATUS_ORDERING
        )
      )
    ).toEqual([...LABEL_ASCENDING].reverse().concat("unranked"));
  });

  it("defaults to today's ordering when a caller resolves nothing", () => {
    expect(
      ids(sortBranchRows(statusRows(), BranchSortKey.Status, BranchSortDir.Asc))
    ).toEqual(
      ids(
        sortBranchRows(
          statusRows(),
          BranchSortKey.Status,
          BranchSortDir.Asc,
          true,
          DEFAULT_BRANCH_STATUS_ORDERING
        )
      )
    );
  });
});

function ids(rows: BranchRow[]): string[] {
  return rows.map((item) => item.id);
}

describe("Branch list renderer ordering semantics (ISS-9585)", () => {
  it("collates names rather than ranking them by code unit", () => {
    const rows = [
      row({ id: "Zeta", branchName: "Zeta" }),
      row({ id: "alpha", branchName: "alpha" }),
      row({ id: "arger", branchName: "ärger" }),
      row({ id: "Beta", branchName: "Beta" }),
    ];

    expect(
      sortBranchRows(rows, BranchSortKey.Name, BranchSortDir.Asc).map(
        (r) => r.id
      )
    ).toEqual(["alpha", "arger", "Beta", "Zeta"]);
  });
});

describe("Branch list renderer ordering semantics — remaining arms (ISS-9585)", () => {
  it("collates the canonical-identity tie-break between otherwise equal rows", () => {
    const rows = [
      row({ id: "z", canonicalIdentity: "Zeta", sessionCount: 1 }),
      row({ id: "a", canonicalIdentity: "alpha", sessionCount: 1 }),
      row({ id: "b", canonicalIdentity: "Beta", sessionCount: 1 }),
    ];

    expect(
      ids(sortBranchRows(rows, BranchSortKey.Sessions, BranchSortDir.Asc))
    ).toEqual(["a", "b", "z"]);
  });

  it("collates the repository half of a pull-request sort", () => {
    const rows = [
      row({ id: "z", prRepo: "Zeta/api", prNumber: 1 }),
      row({ id: "a", prRepo: "alpha/api", prNumber: 2 }),
      row({ id: "b", prRepo: "Beta/api", prNumber: 3 }),
    ];

    expect(
      ids(sortBranchRows(rows, BranchSortKey.PullRequest, BranchSortDir.Asc))
    ).toEqual(["a", "b", "z"]);
  });

  it("orders the pull-request number only within one repository", () => {
    const rows = [
      row({ id: "high", prRepo: "acme/api", prNumber: 9 }),
      row({ id: "low", prRepo: "acme/api", prNumber: 2 }),
    ];

    expect(
      ids(sortBranchRows(rows, BranchSortKey.PullRequest, BranchSortDir.Asc))
    ).toEqual(["low", "high"]);
  });

  it("collates the legacy arm, which no production caller reaches", () => {
    const rows = [
      row({ id: "z", branchName: "Zeta" }),
      row({ id: "a", branchName: "alpha" }),
      row({ id: "b", branchName: "Beta" }),
    ];

    expect(
      ids(sortBranchRows(rows, BranchSortKey.Name, BranchSortDir.Asc, false))
    ).toEqual(["a", "b", "z"]);
  });
});

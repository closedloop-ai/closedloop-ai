import { describe, expect, it } from "vitest";
import {
  ARTIFACT_STATUS_ROOT,
  DISPLAYED_ARTIFACT_STATUS,
} from "./artifact-status.ts";
import {
  artifactStatusLabelRankOrNull,
  artifactStatusLabelRanksFor,
} from "./artifact-status-label-order.ts";
import { ISSUE_STATUS_MAPPING } from "./artifact-status-mapping.ts";
import { IssueStatus } from "./document.ts";

function sortedIssueStatuses(direction: 1 | -1): string[] {
  const ranks = artifactStatusLabelRanksFor(ISSUE_STATUS_MAPPING);
  return Object.values(IssueStatus).sort(
    (left, right) =>
      direction * ((ranks.get(left) ?? 0) - (ranks.get(right) ?? 0)) ||
      left.localeCompare(right)
  );
}

describe("artifactStatusLabelRankOrNull (ISS-13971)", () => {
  it("ranks the root labels A to Z", () => {
    const roots = [
      ARTIFACT_STATUS_ROOT.Canceled,
      ARTIFACT_STATUS_ROOT.Done,
      ARTIFACT_STATUS_ROOT.InProgress,
      ARTIFACT_STATUS_ROOT.InReview,
      ARTIFACT_STATUS_ROOT.Todo,
    ];
    const ranks = roots.map((root) => artifactStatusLabelRankOrNull({ root }));

    expect(ranks.every((rank) => rank !== null)).toBe(true);
    expect(ranks).toEqual([...ranks].sort((a, b) => (a ?? 0) - (b ?? 0)));
    expect(new Set(ranks).size).toBe(roots.length);
  });

  it("places a root-only status ahead of its detailed siblings", () => {
    const rootOnly = artifactStatusLabelRankOrNull(
      ISSUE_STATUS_MAPPING[IssueStatus.Todo]
    );
    const detailed = artifactStatusLabelRankOrNull(
      ISSUE_STATUS_MAPPING[IssueStatus.Backlog]
    );

    expect(rootOnly).not.toBeNull();
    expect(rootOnly ?? 0).toBeLessThan(detailed ?? 0);
  });

  it("reports unknown, absent and unrecognized statuses as unranked", () => {
    expect(
      artifactStatusLabelRankOrNull({ root: DISPLAYED_ARTIFACT_STATUS.Unknown })
    ).toBeNull();
    expect(artifactStatusLabelRankOrNull({ root: "nope" as never })).toBeNull();
    expect(artifactStatusLabelRankOrNull(null)).toBeNull();
    expect(artifactStatusLabelRankOrNull(undefined)).toBeNull();
  });
});

describe("artifactStatusLabelRanksFor (ISS-13971)", () => {
  const ASCENDING = [
    IssueStatus.Canceled,
    IssueStatus.Done,
    IssueStatus.InProgress,
    IssueStatus.Blocked,
    IssueStatus.InReview,
    IssueStatus.Todo,
    IssueStatus.Backlog,
    IssueStatus.Triage,
  ];

  it("orders issue statuses A to Z ascending and Z to A descending", () => {
    expect(sortedIssueStatuses(1)).toEqual(ASCENDING);
    expect(sortedIssueStatuses(-1)).toEqual([...ASCENDING].reverse());
  });

  it("omits a status whose fold has no label rank", () => {
    const ranks = artifactStatusLabelRanksFor({
      LEGACY: { root: DISPLAYED_ARTIFACT_STATUS.Unknown },
      [IssueStatus.Done]: ISSUE_STATUS_MAPPING[IssueStatus.Done],
    });

    expect([...ranks.keys()]).toEqual([IssueStatus.Done]);
  });
});

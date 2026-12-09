import {
  BranchMetricAvailability,
  BranchMetricDisclosure,
} from "@repo/api/src/types/branch-metrics";
import {
  reconcileBranchPublicationLoc,
  sumBranchPublicationLoc,
} from "@repo/lib/branches/branch-publication-loc";
import { describe, expect, it } from "vitest";
import {
  cloudRow,
  orgMergedAdmissionForRows,
} from "@/__tests__/support/branches/branch-canonical-metric-projection.test-helpers";
import { projectCloudCanonicalMetrics } from "./branch-canonical-metric-projection";
import { cloudPublicationLocEvidence } from "./branch-publication-loc-projection";
import {
  type BranchPushLocAtom,
  withBranchPushLocEvidence,
} from "./branch-push-loc-read";

const HEAD_SHA = "a".repeat(40);
const BASE_SHA = "b".repeat(40);
const MID_SHA = "c".repeat(40);

function pushAtom(
  branchArtifactId: string,
  overrides: Partial<BranchPushLocAtom> = {}
): BranchPushLocAtom {
  const occurredAt =
    overrides.occurredAt ?? new Date("2026-08-01T00:00:00.000Z");
  return {
    branchArtifactId,
    sourceEventId: "delivery-1",
    occurredAt,
    createdAt: occurredAt,
    beforeSha: BASE_SHA,
    afterSha: MID_SHA,
    linesAdded: 10,
    linesRemoved: 2,
    ...overrides,
  };
}

function pushOnlyRow(id: string, firstPushedAt: string) {
  const row = cloudRow(id, firstPushedAt, 1);
  row.pullRequestDetails = [];
  return row;
}

function evidenceFor(
  rows: readonly ReturnType<typeof cloudRow>[],
  atomsByBranchId: ReadonlyMap<string, readonly BranchPushLocAtom[]>,
  truncatedBranchIds: ReadonlySet<string> = new Set()
) {
  return cloudPublicationLocEvidence(
    withBranchPushLocEvidence([...rows], {
      byBranchId: atomsByBranchId,
      unusableByBranchId: new Map(),
      truncatedBranchIds,
    }),
    orgMergedAdmissionForRows(...rows)
  );
}

function totalLocPushedFor(
  rows: readonly ReturnType<typeof cloudRow>[],
  atomsByBranchId: ReadonlyMap<string, readonly BranchPushLocAtom[]>,
  window: { startDate: string; endDate: string },
  now = "2026-08-20T00:00:00.000Z",
  observed: Parameters<typeof projectCloudCanonicalMetrics>[7] = {}
) {
  const metrics = projectCloudCanonicalMetrics(
    withBranchPushLocEvidence([...rows], {
      byBranchId: atomsByBranchId,
      unusableByBranchId: new Map(),
      truncatedBranchIds: new Set(),
    }),
    {
      startDate: new Date(window.startDate),
      endDate: new Date(window.endDate),
    },
    new Date(now),
    orgMergedAdmissionForRows(...rows),
    undefined,
    undefined,
    undefined,
    observed
  );
  const totalLocPushed = metrics.totalLocPushed;
  if (!totalLocPushed) {
    throw new Error("Expected the bundle to publish a pushed-LOC metric");
  }
  return totalLocPushed.current;
}

describe("ISS-10009 part 2 — windowed per-push LOC", () => {
  it("attributes each captured push to the window it was pushed in", () => {
    const row = pushOnlyRow("multi-window", "2026-08-01T00:00:00.000Z");
    const atoms = new Map([
      [
        row.id,
        [
          pushAtom(row.id, {
            sourceEventId: "delivery-early",
            occurredAt: new Date("2026-08-02T00:00:00.000Z"),
            beforeSha: BASE_SHA,
            afterSha: MID_SHA,
            linesAdded: 30,
            linesRemoved: 0,
          }),
          pushAtom(row.id, {
            sourceEventId: "delivery-late",
            occurredAt: new Date("2026-08-12T00:00:00.000Z"),
            beforeSha: MID_SHA,
            afterSha: HEAD_SHA,
            linesAdded: 7,
            linesRemoved: 0,
          }),
        ],
      ],
    ]);

    const earlyWindow = totalLocPushedFor(
      [row],
      atoms,
      {
        startDate: "2026-07-31T00:00:00.000Z",
        endDate: "2026-08-07T00:00:00.000Z",
      },
      "2026-08-07T00:00:00.000Z"
    );
    const lateWindow = totalLocPushedFor([row], atoms, {
      startDate: "2026-08-08T00:00:00.000Z",
      endDate: "2026-08-15T00:00:00.000Z",
    });

    expect(earlyWindow.value).toBe(30);
    expect(lateWindow.value).toBe(7);
  });

  it("records an unmeasured push as a timed gap, never as zero lines", () => {
    const row = pushOnlyRow("unmeasured", "2026-08-01T00:00:00.000Z");
    const evidence = evidenceFor(
      [row],
      new Map([
        [
          row.id,
          [
            pushAtom(row.id, {
              sourceEventId: "delivery-null",
              occurredAt: new Date("2026-08-02T00:00:00.000Z"),
              linesAdded: null,
              linesRemoved: null,
            }),
          ],
        ],
      ])
    );

    expect(evidence.contributions).toEqual([]);
    expect(evidence.coverageGaps).toContainEqual({
      sourceEventId: "push-loc:delivery-null",
      occurredAt: "2026-08-02T00:00:00.000Z",
    });
  });

  it("discloses a captured push the read could not place on a sha range", () => {
    const row = pushOnlyRow("unusable", "2026-08-01T00:00:00.000Z");
    const evidence = cloudPublicationLocEvidence(
      withBranchPushLocEvidence([row], {
        byBranchId: new Map(),
        unusableByBranchId: new Map([
          [
            row.id,
            [
              {
                branchArtifactId: row.id,
                sourceEventId: "delivery-no-range",
                occurredAt: new Date("2026-08-02T00:00:00.000Z"),
              },
            ],
          ],
        ]),
        truncatedBranchIds: new Set(),
      }),
      orgMergedAdmissionForRows(row)
    );

    expect(evidence.contributions).toEqual([]);
    expect(evidence.coverageGaps).toEqual([
      {
        sourceEventId: "push-loc:delivery-no-range",
        occurredAt: "2026-08-02T00:00:00.000Z",
      },
      {
        sourceEventId: "push-loc-pre-capture:unusable",
        occurredAt: "2026-08-01T00:00:00.000Z",
        affectsUntil: "2026-08-02T00:00:00.000Z",
      },
    ]);
    expect(evidence.coverageComplete).toBe(false);
  });

  it("makes a never-captured branch's shortfall reach every window", () => {
    const row = pushOnlyRow("never-captured", "2026-06-01T00:00:00.000Z");
    const evidence = evidenceFor([row], new Map());

    expect(evidence.coverageGaps).toEqual([
      { sourceEventId: "successful-push:never-captured", occurredAt: null },
    ]);
    const farWindow = totalLocPushedFor([row], new Map(), {
      startDate: "2026-08-01T00:00:00.000Z",
      endDate: "2026-08-08T00:00:00.000Z",
    });
    expect(farWindow.state).not.toBe(BranchMetricAvailability.Complete);
  });

  it("drops merged-PR evidence a captured push already covers", () => {
    const row = cloudRow("merged-covered", "2026-08-01T00:00:00.000Z", 1);
    const evidence = evidenceFor(
      [row],
      new Map([
        [
          row.id,
          [
            pushAtom(row.id, {
              sourceEventId: "delivery-head",
              occurredAt: new Date("2026-08-01T00:00:00.000Z"),
              beforeSha: BASE_SHA,
              afterSha: HEAD_SHA,
              linesAdded: 10,
              linesRemoved: 2,
            }),
          ],
        ],
      ])
    );

    expect(evidence.contributions).toEqual([
      {
        sourceEventId: "push-loc:delivery-head",
        changeIdentity: `org/repo:${BASE_SHA}..${HEAD_SHA}`,
        branchId: row.id,
        occurredAt: "2026-08-01T00:00:00.000Z",
        additions: 10,
        deletions: 2,
        source: "successful_push",
      },
    ]);
    expect(evidence.coverageGaps).toEqual([]);
  });

  it("keeps the covered change countable instead of deleting it", () => {
    const row = cloudRow("merged-survives", "2026-08-01T00:00:00.000Z", 1);
    const metric = totalLocPushedFor(
      [row],
      new Map([
        [
          row.id,
          [
            pushAtom(row.id, {
              sourceEventId: "delivery-head",
              occurredAt: new Date("2026-08-01T00:00:00.000Z"),
              beforeSha: BASE_SHA,
              afterSha: HEAD_SHA,
              linesAdded: 40,
              linesRemoved: 5,
            }),
          ],
        ],
      ]),
      {
        startDate: "2026-07-28T00:00:00.000Z",
        endDate: "2026-08-04T00:00:00.000Z",
      },
      "2026-08-04T00:00:00.000Z"
    );

    expect(metric).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 45,
    });
  });

  it("keeps merged-PR evidence no captured push covers", () => {
    const row = cloudRow("merged-uncovered", "2026-08-01T00:00:00.000Z", 1);
    const evidence = evidenceFor(
      [row],
      new Map([
        [
          row.id,
          [
            pushAtom(row.id, {
              sourceEventId: "delivery-other",
              beforeSha: BASE_SHA,
              afterSha: MID_SHA,
            }),
          ],
        ],
      ])
    );

    expect(evidence.contributions).toContainEqual(
      expect.objectContaining({
        sourceEventId: "merged-pr:pr-merged-uncovered",
      })
    );
  });

  it("drops push contributions rather than sum them beside an uncovered merge", () => {
    const row = cloudRow("chain-broken", "2026-08-01T00:00:00.000Z", 1);
    const evidence = evidenceFor(
      [row],
      new Map([
        [
          row.id,
          [
            pushAtom(row.id, {
              sourceEventId: "delivery-mid",
              occurredAt: new Date("2026-08-01T00:00:00.000Z"),
              beforeSha: BASE_SHA,
              afterSha: MID_SHA,
              linesAdded: 30,
              linesRemoved: 0,
            }),
          ],
        ],
      ])
    );

    expect(evidence.contributions).toEqual([
      expect.objectContaining({ sourceEventId: "merged-pr:pr-chain-broken" }),
    ]);
    expect(evidence.coverageGaps).toEqual([
      {
        sourceEventId: "push-loc-uncovered-merge:chain-broken",
        occurredAt: null,
      },
    ]);
    expect(evidence.coverageComplete).toBe(false);
  });

  it("counts the chain-broken branch's captured push when the org-lifetime gate holds (ISS-13945)", () => {
    const row = cloudRow("chain-broken", "2026-08-01T00:00:00.000Z", 1);
    const metric = totalLocPushedFor(
      [row],
      new Map([
        [
          row.id,
          [
            pushAtom(row.id, {
              sourceEventId: "delivery-mid",
              occurredAt: new Date("2026-08-01T00:00:00.000Z"),
              beforeSha: BASE_SHA,
              afterSha: MID_SHA,
              linesAdded: 30,
              linesRemoved: 0,
            }),
          ],
        ],
      ]),
      {
        startDate: "2026-07-29T00:00:00.000Z",
        endDate: "2026-08-04T23:59:59.999Z",
      },
      "2026-08-20T00:00:00.000Z",
      { pushCaptureObserved: true }
    );

    expect(metric).toEqual({
      state: BranchMetricAvailability.Partial,
      value: 30,
      disclosure: BranchMetricDisclosure.PushedLocIncomplete,
    });
  });

  it("keeps every merged PR when only some merged heads have captured pushes", () => {
    const row = cloudRow("mixed-pr", "2026-08-01T00:00:00.000Z", 1);
    row.pullRequestDetails = [
      ...row.pullRequestDetails,
      {
        ...row.pullRequestDetails[0],
        id: "pr-mixed-pr-2",
        number: 2,
        headRefOid: MID_SHA,
        additions: 100,
        deletions: 3,
        mergedAt: new Date("2026-08-02T00:00:00.000Z"),
        closedAt: new Date("2026-08-02T00:00:00.000Z"),
      },
    ];
    row._count = { pullRequestDetails: 2 };
    const evidence = evidenceFor(
      [row],
      new Map([
        [row.id, [pushAtom(row.id, { afterSha: HEAD_SHA, linesAdded: 4 })]],
      ])
    );

    expect(evidence.contributions).toEqual([
      {
        sourceEventId: "merged-pr:pr-mixed-pr",
        changeIdentity: `org/repo:${HEAD_SHA}`,
        branchId: row.id,
        occurredAt: "2026-08-01T00:00:00.000Z",
        additions: 10,
        deletions: 2,
        source: "merged_pull_request",
      },
      {
        sourceEventId: "merged-pr:pr-mixed-pr-2",
        changeIdentity: `org/repo:${MID_SHA}`,
        branchId: row.id,
        occurredAt: "2026-08-02T00:00:00.000Z",
        additions: 100,
        deletions: 3,
        source: "merged_pull_request",
      },
    ]);
    const reconciled = reconcileBranchPublicationLoc(evidence.contributions);
    expect(reconciled.conflicted).toBe(false);
    expect(sumBranchPublicationLoc(reconciled.values)).toBe(115);
    expect(evidence.coverageGaps).toEqual([
      { sourceEventId: "push-loc-uncovered-merge:mixed-pr", occurredAt: null },
    ]);
    expect(evidence.coverageComplete).toBe(false);
  });

  it("drops every merged PR its own captured push covers", () => {
    const row = cloudRow("multi-pr", "2026-08-01T00:00:00.000Z", 1);
    const secondPullRequest = {
      ...row.pullRequestDetails[0],
      id: "pr-multi-pr-2",
      number: 2,
      headRefOid: MID_SHA,
      additions: 100,
      deletions: 0,
      mergedAt: new Date("2026-08-02T00:00:00.000Z"),
      closedAt: new Date("2026-08-02T00:00:00.000Z"),
    };
    row.pullRequestDetails = [row.pullRequestDetails[0], secondPullRequest];
    row._count = { pullRequestDetails: 2 };
    const evidence = evidenceFor(
      [row],
      new Map([
        [
          row.id,
          [
            pushAtom(row.id, {
              sourceEventId: "delivery-pr1",
              occurredAt: new Date("2026-08-01T00:00:00.000Z"),
              beforeSha: BASE_SHA,
              afterSha: HEAD_SHA,
              linesAdded: 4,
              linesRemoved: 1,
            }),
            pushAtom(row.id, {
              sourceEventId: "delivery-pr2",
              occurredAt: new Date("2026-08-02T00:00:00.000Z"),
              beforeSha: HEAD_SHA,
              afterSha: MID_SHA,
              linesAdded: 6,
              linesRemoved: 2,
            }),
          ],
        ],
      ])
    );

    expect(evidence.contributions.map((c) => c.sourceEventId)).toEqual([
      "push-loc:delivery-pr1",
      "push-loc:delivery-pr2",
    ]);
    expect(evidence.coverageGaps).toEqual([]);
    expect(evidence.coverageComplete).toBe(true);
  });

  it("lets an unmeasured push claim its head rather than inflate the total", () => {
    const row = cloudRow(
      "merged-unmeasured-head",
      "2026-08-01T00:00:00.000Z",
      1
    );
    const evidence = evidenceFor(
      [row],
      new Map([
        [
          row.id,
          [
            pushAtom(row.id, {
              sourceEventId: "delivery-measured",
              beforeSha: BASE_SHA,
              afterSha: MID_SHA,
              linesAdded: 6,
              linesRemoved: 0,
            }),
            pushAtom(row.id, {
              sourceEventId: "delivery-unmeasured-head",
              beforeSha: MID_SHA,
              afterSha: HEAD_SHA,
              linesAdded: null,
              linesRemoved: null,
            }),
          ],
        ],
      ])
    );

    expect(
      evidence.contributions.map((contribution) => contribution.sourceEventId)
    ).toEqual(["push-loc:delivery-measured"]);
    expect(evidence.coverageGaps).toContainEqual(
      expect.objectContaining({
        sourceEventId: "push-loc:delivery-unmeasured-head",
      })
    );
  });

  it("discloses Partial for a cohort holding a branch capture never saw", () => {
    const captured = pushOnlyRow("captured", "2026-08-02T00:00:00.000Z");
    const uncaptured = pushOnlyRow("uncaptured", "2026-08-02T00:00:00.000Z");
    const atoms = new Map([
      [
        captured.id,
        [
          pushAtom(captured.id, {
            occurredAt: new Date("2026-08-02T00:00:00.000Z"),
            linesAdded: 12,
            linesRemoved: 3,
          }),
        ],
      ],
    ]);
    const window = {
      startDate: "2026-07-31T00:00:00.000Z",
      endDate: "2026-08-07T00:00:00.000Z",
    };

    const mixedCohort = totalLocPushedFor(
      [captured, uncaptured],
      atoms,
      window,
      "2026-08-07T00:00:00.000Z"
    );
    const capturedAlone = totalLocPushedFor(
      [captured],
      atoms,
      window,
      "2026-08-07T00:00:00.000Z"
    );

    expect(mixedCohort).toEqual({
      state: BranchMetricAvailability.Partial,
      value: 15,
      disclosure: BranchMetricDisclosure.PushedLocIncomplete,
    });
    expect(capturedAlone).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 15,
    });
  });

  it("stamps the pre-capture gap at the branch's first push", () => {
    const row = pushOnlyRow("pre-capture", "2026-06-01T00:00:00.000Z");
    const evidence = evidenceFor(
      [row],
      new Map([
        [
          row.id,
          [
            pushAtom(row.id, {
              occurredAt: new Date("2026-08-02T00:00:00.000Z"),
            }),
          ],
        ],
      ])
    );

    expect(evidence.coverageGaps).toEqual([
      {
        sourceEventId: "push-loc-pre-capture:pre-capture",
        occurredAt: "2026-06-01T00:00:00.000Z",
        affectsUntil: "2026-08-02T00:00:00.000Z",
      },
    ]);
    expect(evidence.coverageComplete).toBe(false);
  });

  it("discloses a window lying wholly inside the pre-capture era", () => {
    const row = pushOnlyRow("mid-era", "2026-06-01T00:00:00.000Z");
    const atoms = new Map([
      [
        row.id,
        [
          pushAtom(row.id, {
            occurredAt: new Date("2026-08-02T00:00:00.000Z"),
            linesAdded: 9,
            linesRemoved: 0,
          }),
        ],
      ],
    ]);

    const insideEra = totalLocPushedFor(
      [row],
      atoms,
      {
        startDate: "2026-06-15T00:00:00.000Z",
        endDate: "2026-06-22T00:00:00.000Z",
      },
      "2026-06-22T00:00:00.000Z"
    );
    const afterCapture = totalLocPushedFor([row], atoms, {
      startDate: "2026-08-02T00:00:00.000Z",
      endDate: "2026-08-09T00:00:00.000Z",
    });

    expect(insideEra.state).toBe(BranchMetricAvailability.Partial);
    expect(afterCapture).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 9,
    });
  });

  it("raises no pre-capture gap when capture covers the first push", () => {
    const row = pushOnlyRow("fully-captured", "2026-08-02T00:00:00.000Z");
    const evidence = evidenceFor(
      [row],
      new Map([
        [
          row.id,
          [
            pushAtom(row.id, {
              occurredAt: new Date("2026-08-02T00:00:00.000Z"),
            }),
          ],
        ],
      ])
    );

    expect(evidence.coverageGaps).toEqual([]);
    expect(evidence.coverageComplete).toBe(true);
  });

  it("raises no pre-capture gap merely because the row was written after the push", () => {
    const row = pushOnlyRow("write-lag", "2026-08-02T00:00:00.000Z");
    const evidence = evidenceFor(
      [row],
      new Map([
        [
          row.id,
          [
            pushAtom(row.id, {
              occurredAt: new Date("2026-08-02T00:00:00.000Z"),
              createdAt: new Date("2026-08-02T00:00:07.000Z"),
            }),
          ],
        ],
      ])
    );

    expect(evidence.coverageGaps).toEqual([]);
    expect(evidence.coverageComplete).toBe(true);
  });

  it("scopes the unplaceable truncation gap to the branches it read short", () => {
    const short = pushOnlyRow("short-read", "2026-08-01T00:00:00.000Z");
    const whole = pushOnlyRow("whole-read", "2026-08-01T00:00:00.000Z");
    const atom = (id: string) =>
      pushAtom(id, { occurredAt: new Date("2026-08-01T00:00:00.000Z") });
    const evidence = evidenceFor(
      [short, whole],
      new Map([
        [short.id, [atom(short.id)]],
        [whole.id, [atom(whole.id)]],
      ]),
      new Set([short.id])
    );

    expect(evidence.coverageGaps).toEqual([
      { sourceEventId: "push-loc-truncated:short-read", occurredAt: null },
    ]);
    expect(evidence.incompleteBranchIds).toEqual(["short-read"]);
    expect(evidence.completeBranchIds).toEqual(["whole-read"]);
  });

  it("never synthesizes a total from the publication snapshot", () => {
    const row = pushOnlyRow("no-capture", "2026-08-01T00:00:00.000Z");
    const metric = totalLocPushedFor([row], new Map(), {
      startDate: "2026-07-31T00:00:00.000Z",
      endDate: "2026-08-07T00:00:00.000Z",
    });

    expect(row.branch.fileChangeTotals.additions).toBe(10);
    expect(metric).toEqual({
      state: BranchMetricAvailability.Unavailable,
      value: null,
    });
  });
});

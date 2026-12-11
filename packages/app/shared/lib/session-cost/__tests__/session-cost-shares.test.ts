import type { PricedAllocation } from "@repo/lib/allocation/allocation-contract";
import { describe, expect, it } from "vitest";
import {
  aggregateSessionCostShares,
  type CostShareArtifact,
  CostShareArtifactKind,
  reconciledCostUsd,
  type SessionCostAllocation,
  SessionCostCoverage,
  sessionCostAllocationFromPriced,
  singleSessionCostBreakdown,
} from "../session-cost-shares";

const doc: CostShareArtifact = {
  recipientKey: "document:PRD-1",
  kind: CostShareArtifactKind.Document,
  label: "PRD-1",
  title: "Doc",
};
const issue: CostShareArtifact = {
  recipientKey: "document:ISS-2",
  kind: CostShareArtifactKind.Issue,
  label: "ISS-2",
  title: "Issue",
};
const branch: CostShareArtifact = {
  recipientKey: "branch:feat/x",
  kind: CostShareArtifactKind.Branch,
  label: "feat/x",
  title: null,
};

function allocation(
  sessionId: string,
  totalUsd: number | null,
  shares: readonly (readonly [CostShareArtifact, number])[],
  unattributedUsd = 0
): SessionCostAllocation {
  return {
    sessionId,
    sessionLabel: sessionId,
    sessionName: null,
    totalUsd,
    shares: shares.map(([artifact, amountUsd]) => ({ ...artifact, amountUsd })),
    unattributedUsd,
  };
}

describe("sessionCostAllocationFromPriced", () => {
  it("converts micros, sums proven and estimated, and keeps an unnamed recipient as unattributed", () => {
    const priced: PricedAllocation = {
      totalMicros: 10_000_000,
      unattributedMicros: 1_000_000,
      buckets: [],
      recipients: [
        {
          recipientKey: doc.recipientKey,
          provenMicros: 2_000_000,
          estimatedMicros: 1_000_000,
        },
        {
          recipientKey: issue.recipientKey,
          provenMicros: 5_000_000,
          estimatedMicros: 0,
        },
        {
          recipientKey: "document:UNKNOWN",
          provenMicros: 1_000_000,
          estimatedMicros: 0,
        },
      ],
    };
    const result = sessionCostAllocationFromPriced(
      { sessionId: "s1", sessionLabel: "SES-1", sessionName: null },
      priced,
      new Map([
        [doc.recipientKey, doc],
        [issue.recipientKey, issue],
      ])
    );
    expect(result.totalUsd).toBe(10);
    expect(
      result.shares.map((share) => [share.label, share.amountUsd])
    ).toEqual([
      ["ISS-2", 5],
      ["PRD-1", 3],
    ]);
    expect(result.unattributedUsd).toBe(2);
  });

  it("reads a session without an allocation as missing, not zero", () => {
    const result = sessionCostAllocationFromPriced(
      { sessionId: "s1", sessionLabel: "SES-1", sessionName: null },
      null,
      new Map()
    );
    expect(result.totalUsd).toBeNull();
  });
});

describe("aggregateSessionCostShares", () => {
  it("sums shares by artifact, current first, the rest by amount, and reconciles to the total", () => {
    const breakdown = aggregateSessionCostShares(
      [
        allocation(
          "s1",
          10,
          [
            [doc, 2],
            [issue, 6],
          ],
          2
        ),
        allocation("s2", 5, [
          [branch, 4],
          [doc, 1],
        ]),
      ],
      doc
    );
    expect(
      breakdown.rows.map((row) => [row.label, row.amountUsd, row.sessionCount])
    ).toEqual([
      ["PRD-1", 3, 2],
      ["ISS-2", 6, 1],
      ["feat/x", 4, 1],
    ]);
    expect(breakdown.rows[0]?.isCurrent).toBe(true);
    expect(breakdown.rows[0]?.percentOfTotal).toBe(20);
    expect(breakdown.totalUsd).toBe(15);
    expect(breakdown.unattributedUsd).toBe(2);
    expect(reconciledCostUsd(breakdown)).toBe(breakdown.totalUsd);
    expect(breakdown.coverage).toBe(SessionCostCoverage.Complete);
  });

  it("orders equal amounts by recipient, whichever session was read first", () => {
    const order = (sessions: readonly SessionCostAllocation[]) =>
      aggregateSessionCostShares(sessions, doc).rows.map((row) => row.label);
    const issueFirst = [
      allocation("s1", 4, [[issue, 4]]),
      allocation("s2", 4, [[branch, 4]]),
    ];

    expect(order(issueFirst)).toEqual(["PRD-1", "feat/x", "ISS-2"]);
    expect(order([...issueFirst].reverse())).toEqual([
      "PRD-1",
      "feat/x",
      "ISS-2",
    ]);
  });

  it("counts a session listed twice once", () => {
    const once = allocation("s1", 10, [[doc, 10]]);
    const breakdown = aggregateSessionCostShares([once, once], doc);
    expect(breakdown.totalUsd).toBe(10);
    expect(breakdown.sessionCount).toBe(1);
    expect(breakdown.rows[0]?.amountUsd).toBe(10);
  });

  it("keeps the current artifact with no attributed spend as a dash, apart from a measured zero", () => {
    const absent = aggregateSessionCostShares(
      [allocation("s1", 4, [[issue, 4]])],
      doc
    );
    expect(absent.rows[0]).toMatchObject({
      label: "PRD-1",
      amountUsd: null,
      percentOfTotal: null,
    });
    const zero = aggregateSessionCostShares(
      [
        allocation("s1", 4, [
          [issue, 4],
          [doc, 0],
        ]),
      ],
      doc
    );
    expect(zero.rows[0]).toMatchObject({
      label: "PRD-1",
      amountUsd: 0,
      percentOfTotal: 0,
    });
  });

  it("reports partial coverage over the known sessions and unavailable when none is known", () => {
    const partial = aggregateSessionCostShares(
      [allocation("s1", 4, [[doc, 4]]), allocation("s2", null, [])],
      doc
    );
    expect(partial).toMatchObject({
      coverage: SessionCostCoverage.Partial,
      missingSessionCount: 1,
      totalUsd: 4,
    });
    const unavailable = aggregateSessionCostShares(
      [allocation("s2", null, [])],
      doc
    );
    expect(unavailable.coverage).toBe(SessionCostCoverage.Unavailable);
  });
});

describe("singleSessionCostBreakdown", () => {
  it("lists one session's shares without a current artifact", () => {
    const breakdown = singleSessionCostBreakdown(
      allocation(
        "s1",
        10,
        [
          [issue, 6],
          [branch, 3],
        ],
        1
      )
    );
    expect(breakdown.rows.map((row) => row.label)).toEqual(["ISS-2", "feat/x"]);
    expect(breakdown.rows.some((row) => row.isCurrent)).toBe(false);
    expect(reconciledCostUsd(breakdown)).toBe(10);
  });
});

import {
  makeBranchDetail,
  makeBranchSession,
} from "@repo/app/branches/__tests__/branch-fixtures";
import { ActorTurnSide } from "@repo/app/shared/lib/actor-color-domain";
import { describe, expect, it } from "vitest";
import { buildActorColorDomain } from "../timeline-actor-domain";
import { buildSessionTimeline } from "../timeline-buckets";
import { TimelineGrouping } from "../timeline-model";

function timelineOf(
  detail: ReturnType<typeof makeBranchDetail>,
  grouping: TimelineGrouping = TimelineGrouping.SessionOwner
) {
  return buildSessionTimeline(
    detail,
    buildActorColorDomain(detail.sessions.map(sessionActorIdentity)),
    grouping
  );
}

describe("buildSessionTimeline (FEA-3576: per-user cost)", () => {
  it("distributes a session's COST across the hours its burst spans", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: 10,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T12:00:00.000Z",
          estimatedCostUsd: 10,
          ownerUserName: "Cosimo",
          inputTokens: 1000,
        }),
      ],
    });
    const { columns, maxTotal, startMs, endMs } = timelineOf(detail);
    expect(columns).toHaveLength(2);
    expect(columns.map((c) => Math.round(c.total * 100) / 100)).toEqual([5, 5]);
    expect(maxTotal).toBe(5);
    expect(startMs).toBe(Date.parse("2026-06-10T10:00:00.000Z"));
    expect(endMs).toBe(Date.parse("2026-06-10T12:00:00.000Z"));
    const segment = columns[0]?.segments[0];
    expect(segment?.owner).toBe("Cosimo");
    expect(Math.round((segment?.value ?? 0) * 100) / 100).toBe(5);
    expect(Math.round(segment?.input ?? 0)).toBe(500);
    expect(segment?.color).toBe(
      buildActorColorDomain(["legacy:cosimo"]).colorForTurn(
        "Cosimo",
        ActorTurnSide.Human,
        "legacy:cosimo"
      )
    );
  });

  it("synthesizes gap hours between sessions", () => {
    const detail = makeBranchDetail({
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 2,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T13:00:00.000Z",
          endedAt: "2026-06-10T14:00:00.000Z",
          estimatedCostUsd: 1,
          ownerUserName: "Cosimo",
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    expect(columns).toHaveLength(4);
    expect(columns.filter((c) => c.isGap)).toHaveLength(2);
  });

  it("segments an hour by USER and marks concurrent (multi-user) hours", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: 10,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 6,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 4,
          ownerUserName: "Tamsin",
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    expect(columns).toHaveLength(1);
    const column = columns[0];
    expect(column?.hasConcurrency).toBe(true);
    expect(column?.segments.map((s) => s.owner)).toEqual(["Cosimo", "Tamsin"]);
    expect(column?.segments.map((s) => s.value)).toEqual([6, 4]);
    expect(column?.total).toBe(10);
  });

  it("sums multiple sessions of the SAME user into one segment for the hour", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: 5,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 3,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 2,
          ownerUserName: "Cosimo",
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    expect(columns).toHaveLength(1);
    expect(columns[0]?.segments).toHaveLength(1);
    expect(columns[0]?.segments[0]?.owner).toBe("Cosimo");
    expect(columns[0]?.segments[0]?.value).toBe(5);
    expect(columns[0]?.hasConcurrency).toBe(false);
  });

  it("folds sessions with no resolvable user into a null 'unattributed' segment", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: 8,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 5,
          ownerUserName: null,
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 3,
          ownerUserName: "",
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    expect(columns).toHaveLength(1);
    expect(columns[0]?.segments).toHaveLength(1);
    expect(columns[0]?.segments[0]?.owner).toBeNull();
    expect(columns[0]?.segments[0]?.value).toBe(8);
  });

  it("renders a costed user and an unattributed session as two segments", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: 9,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 7,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 2,
          ownerUserName: null,
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    expect(columns[0]?.segments.map((s) => s.owner)).toEqual(["Cosimo", null]);
    expect(columns[0]?.segments.map((s) => s.value)).toEqual([7, 2]);
  });

  it("keeps unavailable-cost human activity visible instead of presenting it as idle", () => {
    const detail = makeBranchDetail({
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: null,
          ownerUserName: "Cosimo",
          inputTokens: 500,
        }),
      ],
    });
    const { columns, maxTotal } = timelineOf(detail);
    expect(columns).toHaveLength(1);
    expect(columns[0]?.segments).toEqual([
      expect.objectContaining({
        costUnavailable: true,
        owner: "Cosimo",
        value: 0,
      }),
    ]);
    expect(columns[0]?.isGap).toBe(false);
    expect(columns[0]?.total).toBe(0);
    expect(maxTotal).toBe(0);
  });

  it("keeps explicit zero-cost human activity visible with a complete zero", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: 0,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 0,
          ownerUserName: "Cosimo",
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    expect(columns[0]).toEqual(
      expect.objectContaining({ isGap: false, total: 0 })
    );
    expect(columns[0]?.segments[0]).toEqual(
      expect.objectContaining({ costUnavailable: false, value: 0 })
    );
  });

  it("scales per-session cost to the branch even-split total so bars reconcile with the header", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: 4,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 6,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 2,
          ownerUserName: "Tamsin",
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    expect(columns).toHaveLength(1);
    expect(columns[0]?.total).toBe(4);
    expect(columns[0]?.segments.map((s) => [s.owner, s.value])).toEqual([
      ["Cosimo", 3],
      ["Tamsin", 1],
    ]);
  });

  it("uses the canonical attributed total for fallback scaling", () => {
    const detail = makeBranchDetail({
      attributedCostUsd: 25,
      estimatedCostUsd: 100,
      sessions: [
        makeBranchSession({
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 100,
          ownerUserName: "Cosimo",
        }),
      ],
    });

    const { columns } = timelineOf(detail);
    expect(columns[0]?.total).toBe(25);
  });

  it("preserves an explicit zero attributed total in the fallback scale", () => {
    const detail = makeBranchDetail({
      attributedCostUsd: 0,
      estimatedCostUsd: 100,
      sessions: [
        makeBranchSession({
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 100,
        }),
      ],
    });

    const { columns } = timelineOf(detail);
    expect(columns[0]?.total).toBe(0);
    expect(columns[0]?.segments[0]?.costUnavailable).toBe(false);
  });

  it("keeps raw session bars unavailable when attributed cost is explicitly null", () => {
    const detail = makeBranchDetail({
      attributedCostUsd: null,
      estimatedCostUsd: 100,
      sessions: [
        makeBranchSession({
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 100,
        }),
      ],
    });

    const { columns } = timelineOf(detail);
    expect(columns[0]?.total).toBe(0);
    expect(columns[0]?.segments[0]).toEqual(
      expect.objectContaining({ costUnavailable: true, value: 0 })
    );
  });

  it("uses the priced Session subtotal for a legacy payload with null top-level cost", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: null,
      sessions: [
        makeBranchSession({
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 100,
        }),
      ],
    });

    const { columns } = timelineOf(detail);
    expect(columns[0]?.total).toBe(100);
    expect(columns[0]?.segments[0]).toEqual(
      expect.objectContaining({ costUnavailable: false, value: 100 })
    );
  });

  it("conserves total cost: a session's spend is distributed ONCE, not double-counted", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: 10,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T13:00:00.000Z",
          estimatedCostUsd: 10,
          ownerUserName: "Cosimo",
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    const summed = columns
      .flatMap((column) => column.segments)
      .reduce((total, segment) => total + segment.value, 0);
    expect(Math.round(summed * 100) / 100).toBe(10);
    const chrisTotal = columns
      .flatMap((column) => column.segments)
      .filter((segment) => segment.owner === "Cosimo")
      .reduce((total, segment) => total + segment.value, 0);
    expect(Math.round(chrisTotal * 100) / 100).toBe(10);
  });

  it("conserves cost across MULTIPLE users without cross-attributing between them", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: 10,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T12:00:00.000Z",
          estimatedCostUsd: 8,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 2,
          ownerUserName: "Tamsin",
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    const all = columns.flatMap((column) => column.segments);
    const sumFor = (owner: string) =>
      Math.round(
        all
          .filter((segment) => segment.owner === owner)
          .reduce((total, segment) => total + segment.value, 0) * 100
      ) / 100;
    expect(sumFor("Cosimo")).toBe(8);
    expect(sumFor("Tamsin")).toBe(2);
    expect(
      Math.round(all.reduce((total, s) => total + s.value, 0) * 100) / 100
    ).toBe(10);
  });

  it("re-cuts the same hourly cost by activity phase without changing totals", () => {
    const start = Date.parse("2026-06-10T10:00:00.000Z");
    const detail = makeBranchDetail({
      estimatedCostUsd: 10,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 10,
          ownerUserName: "Cosimo",
          activitySegments: [
            {
              confidence: 1,
              costUsd: 5,
              inputTokens: 500,
              outputTokens: 0,
              phase: "implement",
              startMs: start,
              endMs: start + 30 * 60_000,
            },
            {
              confidence: 1,
              costUsd: 5,
              inputTokens: 500,
              outputTokens: 0,
              phase: "review",
              startMs: start + 30 * 60_000,
              endMs: start + 60 * 60_000,
            },
          ],
        }),
      ],
    });

    const ownerColumn = timelineOf(detail).columns[0];
    const phaseColumn = timelineOf(detail, TimelineGrouping.ActivityPhase)
      .columns[0];

    expect(ownerColumn?.total).toBe(10);
    expect(phaseColumn?.total).toBe(ownerColumn?.total);
    expect(phaseColumn?.segments.map((segment) => segment.label)).toEqual([
      "Implement",
      "Review",
    ]);
    expect(phaseColumn?.segments.map((segment) => segment.owner)).toEqual([
      null,
      null,
    ]);
    expect(phaseColumn?.segments.map((segment) => segment.value)).toEqual([
      5, 5,
    ]);
  });

  it("uses priced activity phase evidence instead of elapsed duration", () => {
    const start = Date.parse("2026-06-10T10:00:00.000Z");
    const detail = makeBranchDetail({
      estimatedCostUsd: 10,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 10,
          inputTokens: 1000,
          ownerUserName: "Cosimo",
          activitySegments: [
            {
              confidence: 1,
              costUsd: 1,
              inputTokens: 100,
              outputTokens: 0,
              phase: "implement",
              startMs: start,
              endMs: start + 50 * 60_000,
            },
            {
              confidence: 1,
              costUsd: 9,
              inputTokens: 900,
              outputTokens: 0,
              phase: "review",
              startMs: start + 50 * 60_000,
              endMs: start + 60 * 60_000,
            },
          ],
        }),
      ],
    });

    const phaseColumn = timelineOf(detail, TimelineGrouping.ActivityPhase)
      .columns[0];

    expect(phaseColumn?.total).toBe(10);
    expect(phaseColumn?.segments.map((segment) => segment.label)).toEqual([
      "Implement",
      "Review",
    ]);
    expect(phaseColumn?.segments.map((segment) => segment.value)).toEqual([
      1, 9,
    ]);
    expect(phaseColumn?.segments.map((segment) => segment.input)).toEqual([
      100, 900,
    ]);
  });

  it("does not add duration fallback to a metric that already has phase evidence", () => {
    const start = Date.parse("2026-06-10T10:00:00.000Z");
    const detail = makeBranchDetail({
      estimatedCostUsd: 10,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 10,
          inputTokens: 1000,
          ownerUserName: "Cosimo",
          activitySegments: [
            {
              confidence: 1,
              costUsd: 1,
              inputTokens: 100,
              outputTokens: 0,
              phase: "implement",
              startMs: start,
              endMs: start + 40 * 60_000,
            },
            {
              confidence: 1,
              costUsd: 9,
              inputTokens: 900,
              outputTokens: 0,
              phase: "review",
              startMs: start + 40 * 60_000,
              endMs: start + 50 * 60_000,
            },
          ],
        }),
      ],
    });

    const phaseColumn = timelineOf(detail, TimelineGrouping.ActivityPhase)
      .columns[0];
    const segmentValues =
      phaseColumn?.segments.map((segment) => segment.value) ?? [];

    expect(phaseColumn?.total).toBe(10);
    expect(phaseColumn?.segments.map((segment) => segment.label)).toEqual([
      "Implement",
      "Review",
    ]);
    expect(segmentValues).toEqual([1, 9]);
    expect(segmentValues.reduce((total, value) => total + value, 0)).toBe(10);
  });

  it("scales priced activity phase evidence to the branch's even-split session share", () => {
    const start = Date.parse("2026-06-10T10:00:00.000Z");
    const detail = makeBranchDetail({
      estimatedCostUsd: 5,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 10,
          evenSplitCostUsd: 5,
          ownerUserName: "Cosimo",
          activitySegments: [
            {
              confidence: 1,
              costUsd: 1,
              inputTokens: 100,
              outputTokens: 0,
              phase: "implement",
              startMs: start,
              endMs: start + 50 * 60_000,
            },
            {
              confidence: 1,
              costUsd: 9,
              inputTokens: 900,
              outputTokens: 0,
              phase: "review",
              startMs: start + 50 * 60_000,
              endMs: start + 60 * 60_000,
            },
          ],
        }),
      ],
    });

    const phaseColumn = timelineOf(detail, TimelineGrouping.ActivityPhase)
      .columns[0];

    expect(phaseColumn?.total).toBe(5);
    expect(phaseColumn?.segments.map((segment) => segment.value)).toEqual([
      0.5, 4.5,
    ]);
  });

  it("uses the server's per-session even-split share (mixed branch counts) so bars match the header exactly", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: 125,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 100,
          evenSplitCostUsd: 100,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 100,
          evenSplitCostUsd: 25,
          ownerUserName: "Tamsin",
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    expect(columns).toHaveLength(1);
    expect(columns[0]?.segments.map((s) => [s.owner, s.value])).toEqual([
      ["Cosimo", 100],
      ["Tamsin", 25],
    ]);
    expect(columns[0]?.total).toBe(125);
    const summed = columns
      .flatMap((column) => column.segments)
      .reduce((total, segment) => total + segment.value, 0);
    expect(Math.round(summed * 100) / 100).toBe(detail.estimatedCostUsd);
  });

  it("scales only the unstamped residual when per-session shares are mixed", () => {
    const detail = makeBranchDetail({
      attributedCostUsd: 15,
      estimatedCostUsd: 20,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 10,
          evenSplitCostUsd: 10,
          ownerUserName: "Cosimo",
        }),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 10,
          ownerUserName: "Tamsin",
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    expect(columns[0]?.segments.map((s) => [s.owner, s.value])).toEqual([
      ["Cosimo", 10],
      ["Tamsin", 5],
    ]);
    expect(columns[0]?.total).toBe(15);
  });

  it("prefers the per-session even-split share over the branch-wide fallback scale", () => {
    const detail = makeBranchDetail({
      attributedCostUsd: 30,
      estimatedCostUsd: 120,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 30,
          evenSplitCostUsd: 30,
          ownerUserName: "Cosimo",
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    expect(columns[0]?.total).toBe(30);
  });

  it("does NOT double-count cost when a branch carries DUPLICATE session rows", () => {
    const dup = {
      sessionId: "s1",
      startedAt: "2026-06-10T10:00:00.000Z",
      endedAt: "2026-06-10T11:00:00.000Z",
      estimatedCostUsd: 10,
      ownerUserName: "Cosimo",
    } as const;
    const detail = makeBranchDetail({
      estimatedCostUsd: 10,
      sessions: [makeBranchSession(dup), makeBranchSession(dup)],
    });
    const { columns } = timelineOf(detail);
    expect(columns).toHaveLength(1);
    expect(columns[0]?.segments).toHaveLength(1);
    expect(columns[0]?.segments[0]?.owner).toBe("Cosimo");
    expect(columns[0]?.segments[0]?.value).toBe(10);
    expect(columns[0]?.total).toBe(10);
    const summed = columns
      .flatMap((column) => column.segments)
      .reduce((total, segment) => total + segment.value, 0);
    expect(summed).toBe(10);
  });

  it("dedups duplicate per-session even-split rows (numerator uses the same deduped set as the header)", () => {
    const s1 = {
      sessionId: "s1",
      startedAt: "2026-06-10T10:00:00.000Z",
      endedAt: "2026-06-10T11:00:00.000Z",
      estimatedCostUsd: 100,
      evenSplitCostUsd: 25,
      ownerUserName: "Tamsin",
    } as const;
    const detail = makeBranchDetail({
      estimatedCostUsd: 125,
      sessions: [
        makeBranchSession(s1),
        makeBranchSession(s1),
        makeBranchSession({
          sessionId: "s2",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 100,
          evenSplitCostUsd: 100,
          ownerUserName: "Cosimo",
        }),
      ],
    });
    const { columns } = timelineOf(detail);
    const summed = columns
      .flatMap((column) => column.segments)
      .reduce((total, segment) => total + segment.value, 0);
    expect(Math.round(summed * 100) / 100).toBe(detail.estimatedCostUsd);
    const tamsin = columns
      .flatMap((column) => column.segments)
      .filter((segment) => segment.owner === "Tamsin")
      .reduce((total, segment) => total + segment.value, 0);
    expect(Math.round(tamsin * 100) / 100).toBe(25);
  });

  it("retains loaded non-bucketable Session identity and reconciles chartable cost", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: 12,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          slug: "SES-1",
          startedAt: "2026-06-10T10:00:00.000Z",
          endedAt: "2026-06-10T11:00:00.000Z",
          estimatedCostUsd: 5,
        }),
        makeBranchSession({
          sessionId: "s2",
          slug: "SES-2",
          startedAt: "2026-06-10T12:00:00.000Z",
          endedAt: "2026-06-10T12:00:00.000Z",
          estimatedCostUsd: 7,
        }),
      ],
    });

    const timeline = timelineOf(detail);

    expect(timeline.chartableCostUsd).toBe(5);
    expect(
      timeline.columns.reduce((total, column) => total + column.total, 0)
    ).toBe(5);
    expect(timeline.nonBucketableSessions).toEqual([
      {
        name: null,
        navigableRef: undefined,
        sessionId: "s2",
        slug: "SES-2",
      },
    ]);
    expect(timeline.distinctSessionCount).toBe(2);
  });

  it("reconciles chartable cost and identifies Sessions truncated by the global span cap", () => {
    const timeline = timelineOf(
      makeBranchDetail({
        estimatedCostUsd: 12,
        sessions: [
          makeBranchSession({
            sessionId: "early",
            startedAt: "2026-01-01T10:00:00.000Z",
            endedAt: "2026-01-01T11:00:00.000Z",
            estimatedCostUsd: 5,
          }),
          makeBranchSession({
            sessionId: "late",
            startedAt: "2026-05-01T10:00:00.000Z",
            endedAt: "2026-05-01T11:00:00.000Z",
            estimatedCostUsd: 7,
          }),
        ],
      })
    );
    const renderedCost = timeline.columns.reduce(
      (total, column) => total + column.total,
      0
    );

    expect(timeline.chartableCostUsd).toBe(5);
    expect(timeline.chartableCostUsd).toBe(renderedCost);
    expect(
      timeline.truncatedSessions.map((session) => session.sessionId)
    ).toEqual(["late"]);
    expect(timeline.nonBucketableSessions).toEqual([]);
  });

  it("retains known rendered cost when one owner-hour also has unpriced activity", () => {
    const timeline = timelineOf(
      makeBranchDetail({
        estimatedCostUsd: 8,
        sessions: [
          makeBranchSession({
            sessionId: "priced",
            startedAt: "2026-06-10T10:00:00.000Z",
            endedAt: "2026-06-10T11:00:00.000Z",
            estimatedCostUsd: 5,
            evenSplitCostUsd: 5,
            ownerUserName: "Cosimo",
          }),
          makeBranchSession({
            sessionId: "unpriced",
            startedAt: "2026-06-10T10:00:00.000Z",
            endedAt: "2026-06-10T11:00:00.000Z",
            estimatedCostUsd: null,
            ownerUserName: "Cosimo",
          }),
          makeBranchSession({
            sessionId: "untimed",
            startedAt: "2026-06-10T12:00:00.000Z",
            endedAt: "2026-06-10T12:00:00.000Z",
            estimatedCostUsd: 3,
          }),
        ],
      })
    );

    expect(timeline.chartableCostUsd).toBe(5);
    expect(timeline.columns[0]?.segments[0]).toEqual(
      expect.objectContaining({
        costUnavailable: true,
        hasKnownCost: true,
        value: 5,
      })
    );
  });

  it("does not fabricate a zero chartable cost when no loaded Session is bucketable", () => {
    const instant = "2026-06-10T10:00:00.000Z";
    const timeline = timelineOf(
      makeBranchDetail({
        estimatedCostUsd: 9,
        sessions: [
          makeBranchSession({
            sessionId: "s1",
            slug: "SES-1",
            startedAt: instant,
            endedAt: instant,
            estimatedCostUsd: 9,
          }),
        ],
      })
    );

    expect(timeline.columns).toEqual([]);
    expect(timeline.chartableCostUsd).toBeNull();
    expect(
      timeline.nonBucketableSessions.map((session) => session.slug)
    ).toEqual(["SES-1"]);
  });

  it("returns an empty timeline when there are no sessions", () => {
    const { chartableCostUsd, columns, startMs } = timelineOf(
      makeBranchDetail({ sessions: [] })
    );
    expect(columns).toEqual([]);
    expect(startMs).toBeNull();
    expect(chartableCostUsd).toBeNull();
  });
});

function sessionActorIdentity(
  session: ReturnType<typeof makeBranchSession>
): string | null {
  const label = session.ownerUserName?.trim();
  return (
    session.ownerUserId?.trim() ||
    (label ? `legacy:${label.toLocaleLowerCase()}` : null)
  );
}

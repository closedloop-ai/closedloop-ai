import {
  makeBranchDetail,
  makeBranchSession,
} from "@repo/app/branches/__tests__/branch-fixtures";
import { describe, expect, it } from "vitest";
import { buildActorColorDomain } from "../timeline-actor-domain";
import { buildSessionTimeline } from "../timeline-buckets";
import {
  resolveKnownTimelineSessionCostSubtotal,
  resolveTimelineSessionCost,
  resolveTimelineSessionCostSubtotal,
} from "../timeline-session-cost";

describe("resolveTimelineSessionCostSubtotal", () => {
  it("uses the full source residual scale for a loaded unstamped subset", () => {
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

    const loadedSessions = detail.sessions.filter(
      (session) => session.sessionId === "s2"
    );

    expect(
      resolveTimelineSessionCostSubtotal(
        detail,
        loadedSessions,
        detail.sessions
      )
    ).toBe(5);
  });
});

describe("resolveKnownTimelineSessionCostSubtotal", () => {
  it("keeps all-unpriced loaded Session evidence unavailable", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: null,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          estimatedCostUsd: null,
        }),
      ],
    });

    expect(
      resolveKnownTimelineSessionCostSubtotal(detail, detail.sessions)
    ).toBeNull();
  });

  it("keeps known zero loaded Session evidence distinct from unavailable", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: null,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          estimatedCostUsd: 0,
        }),
      ],
    });

    expect(
      resolveKnownTimelineSessionCostSubtotal(detail, detail.sessions)
    ).toBe(0);
  });

  it("does not let one real zero price an adjacent unpriced loaded Session", () => {
    const detail = makeBranchDetail({
      estimatedCostUsd: null,
      sessions: [
        makeBranchSession({
          sessionId: "s1",
          estimatedCostUsd: 0,
        }),
        makeBranchSession({
          sessionId: "s2",
          estimatedCostUsd: null,
        }),
      ],
    });

    expect(
      resolveKnownTimelineSessionCostSubtotal(detail, detail.sessions)
    ).toBeNull();
  });
});

describe("a known Session share under an unknown total", () => {
  const detail = makeBranchDetail({
    attributedCostUsd: null,
    estimatedCostUsd: 20,
    sessions: [
      makeBranchSession({
        sessionId: "known",
        startedAt: "2026-06-10T10:00:00.000Z",
        endedAt: "2026-06-10T11:00:00.000Z",
        estimatedCostUsd: 10,
        evenSplitCostUsd: 1.5,
        ownerUserId: "user-known",
      }),
      makeBranchSession({
        sessionId: "unknown",
        startedAt: "2026-06-10T10:00:00.000Z",
        endedAt: "2026-06-10T11:00:00.000Z",
        estimatedCostUsd: 10,
        evenSplitCostUsd: null,
        ownerUserId: "user-unknown",
      }),
    ],
  });
  const [known, unknown] = detail.sessions;

  it("keeps the stamped share and never resurrects raw cost", () => {
    expect(known && resolveTimelineSessionCost(known, 1, true)).toBe(1.5);
    expect(unknown && resolveTimelineSessionCost(unknown, 1, true)).toBe(0);
  });

  it("charts the known row at its share and leaves the unknown row and total unavailable", () => {
    const { chartableCostUsd, columns } = buildSessionTimeline(
      detail,
      buildActorColorDomain(detail.sessions.map((s) => s.ownerUserId ?? null))
    );
    expect(columns[0]?.segments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "user-known",
          costUnavailable: false,
          value: 1.5,
        }),
        expect.objectContaining({
          key: "user-unknown",
          costUnavailable: true,
          value: 0,
        }),
      ])
    );
    expect(columns[0]?.total).toBe(1.5);
    expect(chartableCostUsd).toBeNull();
    expect(
      resolveKnownTimelineSessionCostSubtotal(detail, detail.sessions)
    ).toBeNull();
  });
});

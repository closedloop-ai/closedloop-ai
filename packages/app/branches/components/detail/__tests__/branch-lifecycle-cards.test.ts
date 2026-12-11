import type {
  BranchPageDetail,
  BranchSession,
} from "@repo/api/src/types/branch";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import { describe, expect, it } from "vitest";
import { populatedDetail } from "../../branch-story-metric-fixtures";
import {
  BRANCH_CARD_LABEL,
  branchLifecycleCards,
  branchMainModel,
  modelDisplayName,
} from "../branch-lifecycle-cards";
import { BranchLifecycleFamily } from "../branch-lifecycle-outcome";

const HOUR_MS = 60 * 60 * 1000;
const NOW = Date.parse("2026-11-20T12:00:00.000Z");
const hoursAgo = (hours: number) =>
  new Date(NOW - hours * HOUR_MS).toISOString();

type Session = BranchSession;

function session(overrides: Partial<Session>): Session {
  const [template] = populatedDetail().sessions;
  if (!template) {
    throw new Error("populatedDetail has no session");
  }
  return { ...template, ...overrides };
}

function branch(overrides: Partial<BranchPageDetail> = {}): BranchPageDetail {
  return {
    ...populatedDetail(),
    estimatedCostUsd: 12.5,
    attributedCostUsd: undefined,
    lastActivityAt: hoursAgo(2),
    commits: [
      { sha: "a41c9e2000", committedAt: hoursAgo(30), message: "first" },
      { sha: "c3e8a90000", committedAt: hoursAgo(5), message: "last" },
    ],
    sessions: [
      session({
        sessionId: "s1",
        startedAt: hoursAgo(50),
        inputTokens: 900_000,
        outputTokens: 100_000,
        primaryModel: "claude-opus-5-5",
      }),
      session({
        sessionId: "s2",
        startedAt: hoursAgo(10),
        inputTokens: 150_000,
        outputTokens: 50_000,
        primaryModel: "claude-fable-5-2",
      }),
    ],
    ...overrides,
  };
}

function cards(
  family: BranchLifecycleFamily,
  detail: BranchPageDetail = branch()
) {
  return branchLifecycleCards({ branch: detail, detail, family, now: NOW });
}

describe("ISS-6952 branchLifecycleCards", () => {
  it("keeps the same four slots in order, labelled by state", () => {
    expect(
      cards(BranchLifecycleFamily.InProgress).map((card) => card.label)
    ).toEqual([
      BRANCH_CARD_LABEL.SpendSoFar,
      BRANCH_CARD_LABEL.Tokens,
      BRANCH_CARD_LABEL.BranchAge,
      BRANCH_CARD_LABEL.LastActivity,
    ]);
    expect(
      cards(BranchLifecycleFamily.Stale).map((card) => card.label)
    ).toEqual([
      BRANCH_CARD_LABEL.PotentiallyWasted,
      BRANCH_CARD_LABEL.Tokens,
      BRANCH_CARD_LABEL.BranchAge,
      BRANCH_CARD_LABEL.LastActivity,
    ]);
    expect(
      cards(BranchLifecycleFamily.Merged).map((card) => card.label)
    ).toEqual([
      BRANCH_CARD_LABEL.CompletedCost,
      BRANCH_CARD_LABEL.Tokens,
      BRANCH_CARD_LABEL.LeadTime,
      BRANCH_CARD_LABEL.LastActivity,
    ]);
  });

  it("reads the attributed cost when sent, else the legacy estimate", () => {
    expect(cards(BranchLifecycleFamily.InProgress)[0]?.value).toBe("$12.50");
    expect(
      cards(
        BranchLifecycleFamily.InProgress,
        branch({ attributedCostUsd: 4.25 })
      )[0]?.value
    ).toBe("$4.25");
  });

  it("sums input and output tokens and names the main model", () => {
    expect(cards(BranchLifecycleFamily.InProgress)[1]).toEqual({
      label: BRANCH_CARD_LABEL.Tokens,
      value: "1.2M",
      unit: "tokens",
      detail: "Opus 5.5",
    });
  });

  it("omits the model when no session names one, and the value with no sessions", () => {
    const unnamed = branch({
      sessions: [session({ primaryModel: undefined })],
    });
    expect(
      cards(BranchLifecycleFamily.InProgress, unnamed)[1]
    ).not.toHaveProperty("detail");
    expect(
      cards(BranchLifecycleFamily.InProgress, branch({ sessions: [] }))[1]
    ).toEqual({ label: BRANCH_CARD_LABEL.Tokens, value: null });
  });

  it("measures branch age from the earliest session start or commit", () => {
    expect(cards(BranchLifecycleFamily.Stale)[2]?.value).toBe("2d 2h");
    expect(
      cards(
        BranchLifecycleFamily.Stale,
        branch({ sessions: [], commits: [] })
      )[2]?.value
    ).toBeNull();
  });

  it("shows Lead time once merged and branch age for a cycle closed without merge", () => {
    const metrics = populatedDetail().canonicalMetrics;
    if (!metrics) {
      throw new Error("populatedDetail has no canonical metrics");
    }
    const merged = branch({
      canonicalMetrics: {
        ...metrics,
        leadTimeMs: {
          state: BranchMetricAvailability.Complete,
          value: 26 * HOUR_MS,
        },
        abandonmentTimeMs: {
          state: BranchMetricAvailability.NotApplicable,
          value: null,
        },
      },
    });
    expect(cards(BranchLifecycleFamily.Merged, merged)[2]).toEqual({
      label: BRANCH_CARD_LABEL.LeadTime,
      value: "1d 2h",
    });
    const closed = branch({
      canonicalMetrics: {
        ...metrics,
        abandonmentTimeMs: {
          state: BranchMetricAvailability.Unavailable,
          value: null,
        },
      },
    });
    const branchAge = cards(BranchLifecycleFamily.InProgress, closed)[2];
    expect(branchAge?.label).toBe(BRANCH_CARD_LABEL.BranchAge);
    expect(branchAge?.value).not.toBeNull();
    expect(cards(BranchLifecycleFamily.Merged, closed)[2]).toEqual(branchAge);
  });

  it("never prints a contradictory lead time (negative or non-finite)", () => {
    const metrics = populatedDetail().canonicalMetrics;
    if (!metrics) {
      throw new Error("populatedDetail has no canonical metrics");
    }
    for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const merged = branch({
        canonicalMetrics: {
          ...metrics,
          leadTimeMs: { state: BranchMetricAvailability.Complete, value },
          abandonmentTimeMs: {
            state: BranchMetricAvailability.NotApplicable,
            value: null,
          },
        },
      });
      expect(cards(BranchLifecycleFamily.Merged, merged)[2]).toEqual({
        label: BRANCH_CARD_LABEL.LeadTime,
        value: null,
      });
    }
  });

  it("puts last activity first and the last commit beside it", () => {
    expect(cards(BranchLifecycleFamily.InProgress)[3]).toEqual({
      label: BRANCH_CARD_LABEL.LastActivity,
      value: "2 hours ago",
      detail: "commit 5h ago",
    });
    expect(
      cards(
        BranchLifecycleFamily.InProgress,
        branch({ lastActivityAt: hoursAgo(5) })
      )[3]
    ).toEqual({
      label: BRANCH_CARD_LABEL.LastActivity,
      value: "5 hours ago",
      detail: "commit c3e8a90",
    });
  });

  it("uses branch age until selected-cycle evidence settles", () => {
    expect(
      branchLifecycleCards({
        branch: branch(),
        detail: null,
        family: BranchLifecycleFamily.Merged,
        now: NOW,
      })[2]
    ).toEqual({ label: BRANCH_CARD_LABEL.BranchAge, value: "2d 2h" });
  });

  it.each(["not-a-time", "", "999999-01-01"])(
    "keeps malformed commit time %s from crashing Last activity",
    (committedAt) => {
      const commits = [
        { sha: "invalid", committedAt, message: "invalid time" },
      ];
      expect(
        cards(BranchLifecycleFamily.InProgress, branch({ commits }))[3]
      ).toEqual({
        label: BRANCH_CARD_LABEL.LastActivity,
        value: "2 hours ago",
      });
      expect(
        cards(
          BranchLifecycleFamily.InProgress,
          branch({ commits, lastActivityAt: "" })
        )[3]
      ).toEqual({ label: BRANCH_CARD_LABEL.LastActivity, value: null });
    }
  );

  it("falls back to the last commit, then to nothing", () => {
    expect(
      cards(BranchLifecycleFamily.InProgress, branch({ lastActivityAt: "" }))[3]
    ).toEqual({
      label: BRANCH_CARD_LABEL.LastActivity,
      value: "5 hours ago",
      detail: "commit c3e8a90",
    });
    expect(
      cards(BranchLifecycleFamily.InProgress, branch({ commits: [] }))[3]
    ).toEqual({ label: BRANCH_CARD_LABEL.LastActivity, value: "2 hours ago" });
    expect(
      cards(
        BranchLifecycleFamily.InProgress,
        branch({ lastActivityAt: "", commits: [] })
      )[3]
    ).toEqual({ label: BRANCH_CARD_LABEL.LastActivity, value: null });
  });
});

describe("ISS-6952 branchMainModel", () => {
  it("picks the model with the most tokens, not the most sessions", () => {
    expect(
      branchMainModel([
        session({ primaryModel: "a", inputTokens: 10, outputTokens: 0 }),
        session({ primaryModel: "a", inputTokens: 10, outputTokens: 0 }),
        session({ primaryModel: "b", inputTokens: 30, outputTokens: 0 }),
      ])
    ).toBe("b");
  });

  it("breaks a tie toward the model seen first", () => {
    expect(
      branchMainModel([
        session({ primaryModel: "a", inputTokens: 5, outputTokens: 5 }),
        session({ primaryModel: "b", inputTokens: 10, outputTokens: 0 }),
      ])
    ).toBe("a");
  });

  it("is null when no session names a model", () => {
    expect(branchMainModel([session({ primaryModel: null })])).toBeNull();
  });
});

describe("ISS-6952 modelDisplayName", () => {
  it("names Claude ids by family and version", () => {
    expect(modelDisplayName("claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelDisplayName("claude-fable-5-2")).toBe("Fable 5.2");
    expect(modelDisplayName("claude-opus-4-8[1m]")).toBe("Opus 4.8");
    expect(modelDisplayName("claude-sonnet-4-20250514")).toBe("Sonnet 4");
  });

  it("returns any other id as is", () => {
    expect(modelDisplayName("gpt-5-codex")).toBe("gpt-5-codex");
  });
});

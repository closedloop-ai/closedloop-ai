import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
}));

import { analyticsService } from "../analytics-service";

const ORG = "org-trend-1111";
const ORG_B = "org-trend-2222";
const SESSION_1 = "session-trend-aaaa";
const SESSION_2 = "session-trend-bbbb";
const SESSION_3 = "session-trend-cccc";

const MODEL_CLAUDE = "claude-opus-4-5";
const MODEL_SONNET = "claude-sonnet-4-6";
const PINNED_NOW_MS = Date.parse("2026-07-01T00:00:00.000Z");

type TokenUsageByModel = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCost: number;
};

type UsageRollup = { runtimeMs: number | null } | null;

type SessionFixture = {
  artifactId: string;
  sessionStartedAt: Date;
  sessionEndedAt?: Date | null;
  artifact: { organizationId: string };
  tokenUsageByModel: TokenUsageByModel[];
  usageRollup: UsageRollup;
};

type UsageRowFixture = {
  agentSessionId: string;
  componentKey: string;
  invocationCount: number;
  errorCount: number;
  session: SessionFixture;
};

function makeSession(overrides: {
  artifactId: string;
  sessionStartedAt: Date;
  sessionEndedAt?: Date;
  organizationId?: string;
  tokenUsageByModel?: TokenUsageByModel[];
  runtimeMs?: number | null;
}): SessionFixture {
  return {
    artifactId: overrides.artifactId,
    sessionStartedAt: overrides.sessionStartedAt,
    sessionEndedAt: overrides.sessionEndedAt ?? null,
    artifact: { organizationId: overrides.organizationId ?? ORG },
    tokenUsageByModel: overrides.tokenUsageByModel ?? [],
    usageRollup:
      overrides.runtimeMs === undefined
        ? null
        : { runtimeMs: overrides.runtimeMs },
  };
}

function makeUsageRow(overrides: {
  agentSessionId: string;
  componentKey?: string;
  invocationCount?: number;
  errorCount?: number;
  session: SessionFixture;
}): UsageRowFixture {
  return {
    agentSessionId: overrides.agentSessionId,
    componentKey: overrides.componentKey ?? "general-purpose",
    invocationCount: overrides.invocationCount ?? 1,
    errorCount: overrides.errorCount ?? 0,
    session: overrides.session,
  };
}

function makeTokenUsage(overrides: {
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  estimatedCost?: number;
}): TokenUsageByModel {
  return {
    model: overrides.model,
    inputTokens: overrides.inputTokens ?? 1000,
    outputTokens: overrides.outputTokens ?? 500,
    cacheReadTokens: overrides.cacheReadTokens ?? 0,
    cacheWriteTokens: overrides.cacheWriteTokens ?? 0,
    estimatedCost: overrides.estimatedCost ?? 0.01,
  };
}

type MockDb = {
  agentComponentSessionUsage: { findMany: ReturnType<typeof vi.fn> };
};

function installDb(usageRows: UsageRowFixture[]): ReturnType<typeof vi.fn> {
  const db: MockDb = {
    agentComponentSessionUsage: {
      findMany: vi.fn().mockResolvedValue(usageRows),
    },
  };

  mocks.withDb.mockImplementation((callback: (db: MockDb) => unknown) =>
    callback(db)
  );
  return db.agentComponentSessionUsage.findMany;
}

describe("analyticsService.fetchTokenTrend", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => vi.useRealTimers());
  describe("slug parsing", () => {
    it("returns null when slug has no '::' separator (invalid format)", async () => {
      installDb([]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "invalid-slug",
        {}
      );

      expect(result).toBeNull();
    });

    it("returns null for empty string slug", async () => {
      installDb([]);

      const result = await analyticsService.fetchTokenTrend(ORG, "", {});

      expect(result).toBeNull();
    });

    it("parses a valid kind::key slug and queries the DB with correct fields", async () => {
      const findMany = installDb([]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "command::code-review",
        {}
      );

      expect(result).not.toBeNull();
      expect(result?.slug).toBe("command::code-review");
      expect(result?.points).toHaveLength(0);

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            componentKind: "command",
            componentKeyNormalized: { in: ["code-review"] },
          }),
        })
      );
    });

    it("returns empty points array when slug is valid but no usage rows exist", async () => {
      installDb([]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "skill::test-runner",
        {}
      );

      expect(result?.slug).toBe("skill::test-runner");
      expect(result?.points).toHaveLength(0);
      expect(result?.models).toHaveLength(0);
    });
  });

  describe("org-scoping", () => {
    it("excludes sessions belonging to a different org", async () => {
      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          invocationCount: 5,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: new Date("2026-06-01T10:00:00Z"),
            organizationId: ORG_B,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 1000,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "command::build",
        {}
      );

      expect(result?.points).toHaveLength(0);
      expect(result?.models).toHaveLength(0);
    });

    it("includes sessions belonging to the calling org", async () => {
      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          invocationCount: 3,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: new Date("2026-06-01T10:00:00Z"),
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 2000,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "command::build",
        {}
      );

      expect(result?.points).toHaveLength(1);
    });
  });

  describe("per-(model, session) aggregation", () => {
    it("produces one point per (session × model) pair for a single session with two models", async () => {
      const sessionStartedAt = new Date("2026-06-10T09:00:00Z");

      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          invocationCount: 4,
          errorCount: 1,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt,
            organizationId: ORG,
            tokenUsageByModel: [
              makeTokenUsage({
                model: MODEL_CLAUDE,
                inputTokens: 2000,
                outputTokens: 800,
                estimatedCost: 0.05,
              }),
              makeTokenUsage({
                model: MODEL_SONNET,
                inputTokens: 1000,
                outputTokens: 400,
                estimatedCost: 0.02,
              }),
            ],
            runtimeMs: 3000,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "command::build",
        {}
      );

      expect(result?.points).toHaveLength(2);
      const claudePoint = result?.points.find((p) => p.model === MODEL_CLAUDE);
      const sonnetPoint = result?.points.find((p) => p.model === MODEL_SONNET);

      expect(claudePoint).toBeDefined();
      expect(claudePoint?.sessionId).toBe(SESSION_1);
      expect(claudePoint?.inputTokens).toBe(2000);
      expect(claudePoint?.outputTokens).toBe(800);
      expect(claudePoint?.estimatedCostUsd).toBeCloseTo(0.05);
      expect(claudePoint?.componentInvocations).toBe(4);
      expect(claudePoint?.componentErrorCount).toBe(1);
      expect(claudePoint?.runtimeMs).toBe(3000);

      expect(sonnetPoint?.inputTokens).toBe(1000);
    });

    it("FEA-2990: collapses a session's per-branch usage rows to one point (no token double-count)", async () => {
      const sessionStartedAt = new Date("2026-06-11T09:00:00Z");
      const branchARow = makeUsageRow({
        agentSessionId: SESSION_1,
        invocationCount: 4,
        errorCount: 1,
        session: makeSession({
          artifactId: SESSION_1,
          sessionStartedAt,
          organizationId: ORG,
          tokenUsageByModel: [
            makeTokenUsage({
              model: MODEL_CLAUDE,
              inputTokens: 2000,
              outputTokens: 800,
              estimatedCost: 0.05,
            }),
          ],
          runtimeMs: 3000,
        }),
      });
      const branchBRow = makeUsageRow({
        agentSessionId: SESSION_1,
        invocationCount: 9,
        errorCount: 2,
        session: makeSession({
          artifactId: SESSION_1,
          sessionStartedAt,
          organizationId: ORG,
          tokenUsageByModel: [
            makeTokenUsage({
              model: MODEL_CLAUDE,
              inputTokens: 2000,
              outputTokens: 800,
              estimatedCost: 0.05,
            }),
          ],
          runtimeMs: 3000,
        }),
      });

      installDb([branchARow, branchBRow]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "tool::Bash",
        {}
      );

      expect(result?.points).toHaveLength(1);
      const point = result?.points[0];
      expect(point?.sessionId).toBe(SESSION_1);
      expect(point?.inputTokens).toBe(2000);
      expect(point?.outputTokens).toBe(800);
      expect(point?.estimatedCostUsd).toBeCloseTo(0.05);
      expect(point?.componentInvocations).toBe(13);
      expect(point?.componentErrorCount).toBe(3);
    });

    it("produces two points from two sessions both using the same model", async () => {
      const t1 = new Date("2026-06-01T10:00:00Z");
      const t2 = new Date("2026-06-02T10:00:00Z");

      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: t1,
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 1000,
          }),
        }),
        makeUsageRow({
          agentSessionId: SESSION_2,
          session: makeSession({
            artifactId: SESSION_2,
            sessionStartedAt: t2,
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 2000,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "skill::test-runner",
        {}
      );

      expect(result?.points).toHaveLength(2);
    });
  });

  describe("chronological ordering", () => {
    it("sorts points by sessionStartedAt ascending", async () => {
      const t1 = new Date("2026-06-03T10:00:00Z");
      const t2 = new Date("2026-06-01T10:00:00Z");
      const t3 = new Date("2026-06-02T10:00:00Z");

      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: t1,
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 500,
          }),
        }),
        makeUsageRow({
          agentSessionId: SESSION_2,
          session: makeSession({
            artifactId: SESSION_2,
            sessionStartedAt: t2,
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 500,
          }),
        }),
        makeUsageRow({
          agentSessionId: SESSION_3,
          session: makeSession({
            artifactId: SESSION_3,
            sessionStartedAt: t3,
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 500,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "command::build",
        {}
      );

      const timestamps = result?.points.map((p) => p.sessionStartedAt) ?? [];
      expect(timestamps[0]).toBe(t2.toISOString());
      expect(timestamps[1]).toBe(t3.toISOString());
      expect(timestamps[2]).toBe(t1.toISOString());
    });
  });

  describe("runtimeMs derivation", () => {
    it("uses usageRollup.runtimeMs when available", async () => {
      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: new Date("2026-06-01T10:00:00Z"),
            sessionEndedAt: new Date("2026-06-01T10:10:00Z"),
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 5000,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "command::build",
        {}
      );

      expect(result?.points[0]?.runtimeMs).toBe(5000);
    });

    it("falls back to sessionEndedAt - sessionStartedAt when rollup is absent", async () => {
      const startedAt = new Date("2026-06-01T10:00:00Z");
      const endedAt = new Date("2026-06-01T10:02:00Z");

      const sessionWithoutRollup: SessionFixture = {
        artifactId: SESSION_1,
        sessionStartedAt: startedAt,
        sessionEndedAt: endedAt,
        artifact: { organizationId: ORG },
        tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
        usageRollup: null,
      };

      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          session: sessionWithoutRollup,
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "command::build",
        {}
      );

      expect(result?.points[0]?.runtimeMs).toBe(120_000);
    });

    it("returns null for runtimeMs when neither rollup nor sessionEndedAt is available", async () => {
      const sessionNoEndNoRollup: SessionFixture = {
        artifactId: SESSION_1,
        sessionStartedAt: new Date("2026-06-01T10:00:00Z"),
        sessionEndedAt: null,
        artifact: { organizationId: ORG },
        tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
        usageRollup: null,
      };

      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          session: sessionNoEndNoRollup,
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "command::build",
        {}
      );

      expect(result?.points[0]?.runtimeMs).toBeNull();
    });
  });

  describe("models list", () => {
    it("returns deduplicated sorted models list", async () => {
      const startedAt = new Date("2026-06-01T10:00:00Z");

      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: startedAt,
            organizationId: ORG,
            tokenUsageByModel: [
              makeTokenUsage({ model: MODEL_SONNET }),
              makeTokenUsage({ model: MODEL_CLAUDE }),
            ],
            runtimeMs: 1000,
          }),
        }),
        makeUsageRow({
          agentSessionId: SESSION_2,
          session: makeSession({
            artifactId: SESSION_2,
            sessionStartedAt: new Date("2026-06-02T10:00:00Z"),
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 500,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "skill::eval",
        {}
      );

      expect(result?.models).toHaveLength(2);
      expect(result?.models).toEqual([MODEL_CLAUDE, MODEL_SONNET].sort());
    });
  });

  describe("query filters forwarded to Prisma", () => {
    it("scopes userId to the sessions that user created", async () => {
      const findMany = installDb([]);

      await analyticsService.fetchTokenTrend(ORG, "command::build", {
        userId: "user-abc",
      });

      const where = findMany.mock.calls[0]?.[0].where;
      expect(where.session.artifact).toEqual({
        organizationId: ORG,
        createdById: "user-abc",
      });
    });

    it("includes since/until date filters in the Prisma where clause when provided", async () => {
      const findMany = installDb([]);

      await analyticsService.fetchTokenTrend(ORG, "command::build", {
        since: "2026-06-01T00:00:00Z",
        until: "2026-06-30T23:59:59Z",
      });

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            session: expect.objectContaining({
              sessionStartedAt: expect.objectContaining({
                gte: expect.any(Date),
                lte: expect.any(Date),
              }),
            }),
          }),
        })
      );
    });

    it("FEA-3590: defaults a bounded lookback lower bound when neither since nor until is provided", async () => {
      const findMany = installDb([]);

      vi.useFakeTimers();
      vi.setSystemTime(PINNED_NOW_MS);
      await analyticsService.fetchTokenTrend(ORG, "command::build", {});

      const [call] = findMany.mock.calls;
      const startedAt = (
        call?.[0] as {
          where?: {
            session?: { sessionStartedAt?: { gte?: Date; lte?: Date } };
          };
        }
      )?.where?.session?.sessionStartedAt;

      const lowerBound = startedAt?.gte;
      expect(lowerBound).toBeInstanceOf(Date);
      const lookbackMs = 90 * 24 * 60 * 60 * 1000;
      expect((lowerBound as Date).getTime()).toBe(PINNED_NOW_MS - lookbackMs);
      expect(startedAt?.lte).toBeUndefined();
    });

    it("FEA-3590: honors an explicit since verbatim without applying the default lookback", async () => {
      const findMany = installDb([]);

      await analyticsService.fetchTokenTrend(ORG, "command::build", {
        since: "2026-01-01T00:00:00Z",
      });

      const [call] = findMany.mock.calls;
      const startedAt = (
        call?.[0] as {
          where?: { session?: { sessionStartedAt?: { gte?: Date } } };
        }
      )?.where?.session?.sessionStartedAt;
      const lowerBound = startedAt?.gte;
      expect(lowerBound).toBeInstanceOf(Date);
      expect((lowerBound as Date).toISOString()).toBe(
        "2026-01-01T00:00:00.000Z"
      );
    });
  });

  describe("time-bucketing (sessions on different days)", () => {
    it("sessions on different calendar days appear as distinct points (not merged)", async () => {
      const day1 = new Date("2026-06-01T14:00:00Z");
      const day2 = new Date("2026-06-02T14:00:00Z");

      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          invocationCount: 3,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: day1,
            organizationId: ORG,
            tokenUsageByModel: [
              makeTokenUsage({ model: MODEL_CLAUDE, inputTokens: 1000 }),
            ],
            runtimeMs: 1000,
          }),
        }),
        makeUsageRow({
          agentSessionId: SESSION_2,
          invocationCount: 7,
          session: makeSession({
            artifactId: SESSION_2,
            sessionStartedAt: day2,
            organizationId: ORG,
            tokenUsageByModel: [
              makeTokenUsage({ model: MODEL_CLAUDE, inputTokens: 2000 }),
            ],
            runtimeMs: 1500,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "command::build",
        {}
      );

      expect(result?.points).toHaveLength(2);

      const day1Point = result?.points.find((p) => p.sessionId === SESSION_1);
      const day2Point = result?.points.find((p) => p.sessionId === SESSION_2);

      expect(day1Point?.inputTokens).toBe(1000);
      expect(day1Point?.componentInvocations).toBe(3);

      expect(day2Point?.inputTokens).toBe(2000);
      expect(day2Point?.componentInvocations).toBe(7);
    });
  });

  describe("FEA-3757: case-insensitive componentKey match (zero-token attribution bug)", () => {
    it("matches a typed subagent slug case-insensitively so a mixed-case stored key still attributes tokens", async () => {
      const findMany = vi.fn().mockResolvedValue([
        makeUsageRow({
          agentSessionId: SESSION_1,
          componentKey: "Explore",
          invocationCount: 3,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: new Date("2026-06-01T10:00:00Z"),
            organizationId: ORG,
            tokenUsageByModel: [
              makeTokenUsage({
                model: MODEL_CLAUDE,
                inputTokens: 5000,
                outputTokens: 2000,
              }),
            ],
            runtimeMs: 1000,
          }),
        }),
      ]);
      mocks.withDb.mockImplementation(
        (
          cb: (db: {
            agentComponentSessionUsage: { findMany: typeof findMany };
          }) => unknown
        ) => cb({ agentComponentSessionUsage: { findMany } })
      );

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "subagent::explore",
        {}
      );

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            componentKind: "subagent",
            componentKeyNormalized: { in: ["explore"] },
          }),
        })
      );
      expect(result?.points).toHaveLength(1);
      expect(result?.points[0]?.inputTokens).toBe(5000);
      expect(result?.points[0]?.outputTokens).toBe(2000);
      expect(result?.points[0]?.componentInvocations).toBe(3);
    });
  });

  describe("FEA-3052: subagent rollup parity with the listing", () => {
    it("broadens the Prisma where for the rolled-up general-purpose subagent slug", async () => {
      const findMany = installDb([]);

      await analyticsService.fetchTokenTrend(
        ORG,
        "subagent::general-purpose",
        {}
      );

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            componentKind: "subagent",
            OR: [
              { componentKey: "general-purpose" },
              {
                componentKey: {
                  startsWith: "claude subagent ",
                  mode: "insensitive",
                },
              },
            ],
          }),
        })
      );
    });

    it("keeps an exact componentKey match for a typed (non-rolled-up) subagent slug", async () => {
      const findMany = installDb([]);

      await analyticsService.fetchTokenTrend(
        ORG,
        "subagent::code-reviewer",
        {}
      );

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            componentKind: "subagent",
            componentKeyNormalized: { in: ["code-reviewer"] },
          }),
        })
      );
    });

    it("folds instance-unique 'Claude subagent <hex>' rows into the general-purpose trend", async () => {
      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          componentKey: "general-purpose",
          invocationCount: 2,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: new Date("2026-06-01T10:00:00Z"),
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 1000,
          }),
        }),
        makeUsageRow({
          agentSessionId: SESSION_2,
          componentKey: "Claude subagent ab12cd34",
          invocationCount: 5,
          session: makeSession({
            artifactId: SESSION_2,
            sessionStartedAt: new Date("2026-06-02T10:00:00Z"),
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 2000,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "subagent::general-purpose",
        {}
      );

      expect(result?.points.map((p) => p.sessionId).sort()).toEqual(
        [SESSION_1, SESSION_2].sort()
      );
    });

    it("drops stale instance-alias rows for a re-synced session that also has the general-purpose rollup (no double-count)", async () => {
      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          componentKey: "general-purpose",
          invocationCount: 2,
          errorCount: 1,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: new Date("2026-06-01T10:00:00Z"),
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 1000,
          }),
        }),
        makeUsageRow({
          agentSessionId: SESSION_1,
          componentKey: "Claude subagent ab12cd34",
          invocationCount: 5,
          errorCount: 3,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: new Date("2026-06-01T10:00:00Z"),
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 1000,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "subagent::general-purpose",
        {}
      );

      expect(result?.points).toHaveLength(1);
      expect(result?.points[0]?.sessionId).toBe(SESSION_1);
      expect(result?.points[0]?.componentInvocations).toBe(2);
      expect(result?.points[0]?.componentErrorCount).toBe(1);
    });

    it("drops a 'Claude subagent <non-hex>' startsWith false positive (JS tightening)", async () => {
      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          componentKey: "Claude subagent ab12cd34",
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: new Date("2026-06-01T10:00:00Z"),
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 1000,
          }),
        }),
        makeUsageRow({
          agentSessionId: SESSION_2,
          componentKey: "Claude subagent zzzz",
          session: makeSession({
            artifactId: SESSION_2,
            sessionStartedAt: new Date("2026-06-02T10:00:00Z"),
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 1000,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "subagent::general-purpose",
        {}
      );

      expect(result?.points).toHaveLength(1);
      expect(result?.points[0]?.sessionId).toBe(SESSION_1);
    });
  });

  describe("response envelope", () => {
    it("returns slug, points, and models in the response", async () => {
      const startedAt = new Date("2026-06-01T10:00:00Z");
      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: startedAt,
            organizationId: ORG,
            tokenUsageByModel: [makeTokenUsage({ model: MODEL_CLAUDE })],
            runtimeMs: 1000,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "command::build",
        {}
      );

      expect(result).toMatchObject({
        slug: "command::build",
        points: expect.any(Array),
        models: expect.any(Array),
      });
    });

    it("populates all required TokenTrendPoint fields", async () => {
      const startedAt = new Date("2026-06-05T12:00:00Z");

      installDb([
        makeUsageRow({
          agentSessionId: SESSION_1,
          invocationCount: 6,
          errorCount: 2,
          session: makeSession({
            artifactId: SESSION_1,
            sessionStartedAt: startedAt,
            organizationId: ORG,
            tokenUsageByModel: [
              makeTokenUsage({
                model: MODEL_CLAUDE,
                inputTokens: 3000,
                outputTokens: 1200,
                cacheReadTokens: 100,
                cacheWriteTokens: 50,
                estimatedCost: 0.08,
              }),
            ],
            runtimeMs: 4500,
          }),
        }),
      ]);

      const result = await analyticsService.fetchTokenTrend(
        ORG,
        "command::deploy",
        {}
      );

      const point = result?.points[0];
      expect(point?.sessionId).toBe(SESSION_1);
      expect(point?.sessionStartedAt).toBe(startedAt.toISOString());
      expect(point?.model).toBe(MODEL_CLAUDE);
      expect(point?.inputTokens).toBe(3000);
      expect(point?.outputTokens).toBe(1200);
      expect(point?.cacheReadTokens).toBe(100);
      expect(point?.cacheWriteTokens).toBe(50);
      expect(point?.estimatedCostUsd).toBeCloseTo(0.08);
      expect(point?.runtimeMs).toBe(4500);
      expect(point?.componentInvocations).toBe(6);
      expect(point?.componentErrorCount).toBe(2);
    });
  });
});

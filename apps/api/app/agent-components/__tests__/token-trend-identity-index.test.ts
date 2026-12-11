import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
}));

import { analyticsService } from "../analytics-service";

const ORG = "org-trend-1111";
describe("ISS-6756: indexable identity predicate on the token-trend read", () => {
  const FINGERPRINT = "a".repeat(64);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function installHashRouteDb(): { findMany: ReturnType<typeof vi.fn> } {
    const findMany = vi.fn().mockResolvedValue([]);
    mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
      callback({
        agentComponentSessionUsage: { findMany },
        agentComponentVersion: {
          findMany: vi.fn().mockResolvedValue([
            { componentKey: "Reviewer", contentHash: "hash-a" },
            { componentKey: "reviewer-alias", contentHash: "hash-b" },
          ]),
        },
      })
    );
    return { findMany };
  }

  it("matches the identity on the persisted fold, never on an ILIKE", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
      callback({ agentComponentSessionUsage: { findMany } })
    );

    await analyticsService.fetchTokenTrend(ORG, "skill::deploy", {});

    const where = findMany.mock.calls[0][0].where as Record<string, unknown>;
    expect(where.componentKeyNormalized).toEqual({ in: ["deploy"] });
    expect(where).not.toHaveProperty("componentKey");
    expect(JSON.stringify(where)).not.toContain("insensitive");
  });

  it("keeps the identity predicate when a content scope is also applied", async () => {
    const { findMany } = installHashRouteDb();

    await analyticsService.fetchTokenTrend(ORG, `skill::${FINGERPRINT}`, {});

    const where = findMany.mock.calls[0][0].where as Record<string, unknown>;
    expect(where.componentKeyNormalized).toEqual({
      in: ["reviewer", "reviewer-alias"],
    });
    expect(where.AND).toEqual([
      {
        OR: [
          { componentVersionHash: { in: ["hash-a", "hash-b"] } },
          { definitionVersion: { definitionHash: FINGERPRINT } },
        ],
      },
    ]);
    expect(where).not.toHaveProperty("OR");
  });

  it("keeps the content scope when a cursor is applied to the same read", async () => {
    const { findMany } = installHashRouteDb();

    await analyticsService.fetchTokenTrend(ORG, `skill::${FINGERPRINT}`, {
      cursor: {
        sessionStartedAtMs: Date.parse("2026-07-01T00:00:00.000Z"),
        agentSessionId: "01a08753-c74c-7349-8010-5d07ee4f8bd4",
      },
    });

    const where = findMany.mock.calls[0][0].where as Record<string, unknown>;
    expect(where.AND).toEqual([
      {
        OR: [
          { componentVersionHash: { in: ["hash-a", "hash-b"] } },
          { definitionVersion: { definitionHash: FINGERPRINT } },
        ],
      },
      {
        OR: [
          {
            session: {
              sessionStartedAt: { lt: new Date("2026-07-01T00:00:00.000Z") },
            },
          },
          {
            session: {
              sessionStartedAt: new Date("2026-07-01T00:00:00.000Z"),
            },
            agentSessionId: { gt: "01a08753-c74c-7349-8010-5d07ee4f8bd4" },
          },
        ],
      },
    ]);
  });

  it("asks for no rows at all when the slug carries no name", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
      callback({ agentComponentSessionUsage: { findMany } })
    );

    await analyticsService.fetchTokenTrend(ORG, "skill::", {});

    const where = findMany.mock.calls[0][0].where as Record<string, unknown>;
    expect(where.componentKeyNormalized).toEqual({ in: [] });
  });

  it("drops an alias that folds to nothing rather than emitting it", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
      callback({
        agentComponentSessionUsage: { findMany },
        agentComponentVersion: {
          findMany: vi.fn().mockResolvedValue([
            { componentKey: "Reviewer", contentHash: "hash-a" },
            { componentKey: null, contentHash: "hash-b" },
          ]),
        },
      })
    );

    await analyticsService.fetchTokenTrend(ORG, `skill::${FINGERPRINT}`, {});

    const where = findMany.mock.calls[0][0].where as Record<string, unknown>;
    expect(where.componentKeyNormalized).toEqual({ in: ["reviewer"] });
  });

  it("leaves the rolled-up general-purpose arm on its raw-key OR", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
      callback({ agentComponentSessionUsage: { findMany } })
    );

    await analyticsService.fetchTokenTrend(
      ORG,
      "subagent::general-purpose",
      {}
    );

    const where = findMany.mock.calls[0][0].where as Record<string, unknown>;
    expect(where.OR).toEqual([
      { componentKey: "general-purpose" },
      {
        componentKey: {
          startsWith: "claude subagent ",
          mode: "insensitive",
        },
      },
    ]);
    expect(where).not.toHaveProperty("componentKeyNormalized");
  });
});

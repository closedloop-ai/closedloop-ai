import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  Prisma: {
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings,
      values,
    }),
    join: (values: unknown[]) => ({ values }),
  },
}));

vi.mock("@repo/database", () => ({ Prisma: mocks.Prisma }));

import { computeCohortPerformance } from "../cohort-performance";

const ORGANIZATION_ID = "org-baseline-shape";
const COHORT_SESSION_ID = "session-cohort";
const BASELINE_SESSION_ID = "session-baseline";

const BATCHED_PEAK_IN_FLIGHT = 4;

const EXPECTED_FALLBACK_STATEMENTS = 1;

type ProbeState = { peak: number };

function sessionRow(artifactId: string) {
  return {
    artifactId,
    linesAdded: 100,
    linesRemoved: 0,
    locSource: "git",
    repositoryFullName: "acme/web",
    estimatedCost: 1,
    inputTokens: 10n,
    outputTokens: 10n,
    sessionStartedAt: new Date("2026-08-01T00:00:00.000Z"),
    artifact: { sourceLinks: [] },
  };
}

function installDb() {
  const probe: ProbeState = { peak: 0 };
  let inFlight = 0;

  const tracked =
    <T>(resolve: (args: never) => T) =>
    async (args: never): Promise<T> => {
      inFlight += 1;
      probe.peak = Math.max(probe.peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return resolve(args);
    };

  const queryRaw = vi.fn(tracked(() => [{ unkeyableLoc: 0n, keyedLocs: [] }]));

  const db = {
    sessionDetail: {
      findMany: vi.fn(
        tracked((args: { where: { artifactId?: { notIn?: string[] } } }) =>
          args.where.artifactId?.notIn
            ? [sessionRow(BASELINE_SESSION_ID)]
            : [sessionRow(COHORT_SESSION_ID)]
        )
      ),
      aggregate: vi.fn(
        tracked(() => ({
          _sum: {
            linesAdded: 50,
            linesRemoved: 0,
            estimatedCost: 1,
            inputTokens: 5n,
            outputTokens: 5n,
          },
          _count: { _all: 1, estimatedCost: 1 },
          _min: { estimatedCost: 1 },
        }))
      ),
    },
    $queryRaw: queryRaw,
  };

  return { db, probe, queryRaw };
}

describe("ISS-9114 baseline lane read shape", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("derives the fallback session scope once, in a single statement", async () => {
    const { db, queryRaw } = installDb();

    await computeCohortPerformance(
      db as unknown as Parameters<typeof computeCohortPerformance>[0],
      ORGANIZATION_ID,
      [COHORT_SESSION_ID],
      { cohortSampled: false }
    );

    expect(queryRaw).toHaveBeenCalledTimes(EXPECTED_FALLBACK_STATEMENTS);
  });

  it("issues the independent baseline reads concurrently, not in turn", async () => {
    const { db, probe } = installDb();

    const result = await computeCohortPerformance(
      db as unknown as Parameters<typeof computeCohortPerformance>[0],
      ORGANIZATION_ID,
      [COHORT_SESSION_ID],
      { cohortSampled: false }
    );

    expect(result.locDelta).not.toBeNull();
    expect(probe.peak).toBeGreaterThanOrEqual(BATCHED_PEAK_IN_FLIGHT);
  });
});

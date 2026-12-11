import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  Prisma: {
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings,
      values,
    }),
    join: (values: unknown[]) => ({ values }),
  },
  withDb: vi.fn(),
}));

import {
  type FakeSessionQuery,
  makeFakeDb,
  ORG,
  row,
} from "@/__tests__/support/agent-components/cohort-performance.test-db";
import { SESSION_CANDIDATE_CHUNK_SIZE } from "@/app/agent-sessions/service/session-candidate-stream";
import {
  BASELINE_SAMPLE_CAP,
  computeCohortPerformance,
} from "../cohort-performance";

describe("computeCohortPerformance — the population it measures", () => {
  beforeEach(() => vi.clearAllMocks());

  it("computes over every cohort session past the retired 2,000 scan cap", async () => {
    const sessionQueries: FakeSessionQuery[] = [];
    const ids = Array.from({ length: 2001 }, (_, i) => sessionId(i));
    const db = makeFakeDb({
      cohortRows: [
        row({ id: sessionId(0), loc: 4000, cost: 2, tokens: 4000 }),
        row({
          id: sessionId(2000),
          mergedPrs: [{ repo: "acme/repo", number: 1 }],
        }),
      ],
      baselineSum: {
        linesAdded: 2000,
        linesRemoved: 0,
        estimatedCost: 2,
        inputTokens: 2000n,
        outputTokens: 2000n,
      },
      baselineCostCoverage: { rowCount: 1, pricedRows: 1 },
      sessionQueries,
    });

    const result = await computeCohortPerformance(db, ORG, ids, {
      cohortSampled: false,
    });

    expect(result.mergedPrs).toBe(1);
    expect(result.successRate).toBe(50);
    expect(result.locDelta).not.toBeNull();
    expect(result.mergedPrsTruncated).toBe(false);
    const baselineQuery = sessionQueries.find(
      (query) => query.where.artifactId?.notIn !== undefined
    );
    expect(baselineQuery?.where.artifactId?.notIn).toHaveLength(ids.length);
  });

  it("declares a sampled cohort without changing what it measured", async () => {
    const sessionQueries: FakeSessionQuery[] = [];
    const ids = Array.from({ length: 2001 }, (_, i) => sessionId(i));
    const cohortRows = [
      row({ id: sessionId(0), loc: 4000, cost: 2, tokens: 4000 }),
      row({
        id: sessionId(2000),
        mergedPrs: [{ repo: "acme/repo", number: 1 }],
      }),
    ];
    const baselineSum = {
      linesAdded: 2000,
      linesRemoved: 0,
      estimatedCost: 2,
      inputTokens: 2000n,
      outputTokens: 2000n,
    };

    const whole = await computeCohortPerformance(
      makeFakeDb({ cohortRows, baselineSum }),
      ORG,
      ids,
      { cohortSampled: false }
    );
    const db = makeFakeDb({ cohortRows, baselineSum, sessionQueries });
    const sampled = await computeCohortPerformance(db, ORG, ids, {
      cohortSampled: true,
    });

    expect(sampled.mergedPrsTruncated).toBe(true);
    expect(sampled.successRate).toBe(whole.successRate);
    expect(sampled.mergedPrs).toBe(whole.mergedPrs);
    expect(
      sessionQueries.filter(
        (query) => query.where.artifactId?.notIn !== undefined
      )
    ).toHaveLength(0);
    expect(db.sessionDetail.aggregate).not.toHaveBeenCalled();
    expect(sampled.locDelta).toBeNull();
    expect(sampled.successDelta).toBeNull();
    expect(sampled.tokenEfficiencyDelta).toBeNull();
    expect(sampled.baselineSampleSize).toBeNull();
  });

  it("carries the sampled declaration onto a cohort whose ids match no rows", async () => {
    const result = await computeCohortPerformance(
      makeFakeDb({ cohortRows: [] }),
      ORG,
      ["s1"],
      { cohortSampled: true }
    );

    expect(result.mergedPrs).toBeNull();
    expect(result.mergedPrsTruncated).toBe(true);
  });

  it("walks a cohort wider than one chunk, covering every id exactly once", async () => {
    const cohortChunkReads: string[][] = [];
    const ids = Array.from(
      { length: SESSION_CANDIDATE_CHUNK_SIZE + 1 },
      (_, i) => sessionId(i)
    );
    const db = makeFakeDb({
      cohortRows: [
        row({
          id: sessionId(0),
          mergedPrs: [{ repo: "acme/repo", number: 7 }],
        }),
        row({
          id: sessionId(SESSION_CANDIDATE_CHUNK_SIZE),
          mergedPrs: [{ repo: "acme/repo", number: 7 }],
        }),
      ],
      cohortChunkReads,
    });

    const result = await computeCohortPerformance(db, ORG, ids, {
      cohortSampled: false,
    });

    expect(cohortChunkReads).toHaveLength(2);
    for (const chunk of cohortChunkReads) {
      expect(chunk.length).toBeLessThanOrEqual(SESSION_CANDIDATE_CHUNK_SIZE);
    }
    const walked = cohortChunkReads.flat();
    expect(walked).toHaveLength(ids.length);
    expect(new Set(walked).size).toBe(ids.length);
    expect(result.mergedPrs).toBe(1);
    expect(result.successRate).toBe(100);
  });

  it("rejects the whole read when a later chunk fails, emitting no partial metrics", async () => {
    const ids = Array.from(
      { length: SESSION_CANDIDATE_CHUNK_SIZE + 1 },
      (_, i) => sessionId(i)
    );
    const db = makeFakeDb({
      cohortRows: [row({ id: sessionId(0) })],
      rejectCohortChunkAfter: 1,
    });

    await expect(
      computeCohortPerformance(db, ORG, ids, { cohortSampled: false })
    ).rejects.toThrow("cohort chunk read failed");
  });

  it("skips the baseline and nulls every delta past the bind-parameter ceiling", async () => {
    const sessionQueries: FakeSessionQuery[] = [];
    const ids = Array.from({ length: 40_000 }, (_, i) => sessionId(i));
    const db = makeFakeDb({
      cohortRows: [
        row({
          id: sessionId(0),
          loc: 4000,
          cost: 2,
          tokens: 4000,
          mergedPrs: [{ repo: "acme/repo", number: 1 }],
        }),
      ],
      baselineSum: {
        linesAdded: 2000,
        linesRemoved: 0,
        estimatedCost: 2,
        inputTokens: 2000n,
        outputTokens: 2000n,
      },
      sessionQueries,
    });

    const result = await computeCohortPerformance(db, ORG, ids, {
      cohortSampled: false,
    });

    expect(
      sessionQueries.filter(
        (query) => query.where.artifactId?.notIn !== undefined
      )
    ).toHaveLength(0);
    expect(result.locDelta).toBeNull();
    expect(result.successDelta).toBeNull();
    expect(result.baselineSampleSize).toBeNull();
    expect(result.successRate).toBe(100);
    expect(result.mergedPrs).toBe(1);
  });

  it.each([
    ["a sample smaller than the window", 2, 3, 2],
    ["a sample covering the whole window", 2, 2, null],
    [
      "a sample that filled the cap beside an equal count",
      BASELINE_SAMPLE_CAP,
      BASELINE_SAMPLE_CAP,
      BASELINE_SAMPLE_CAP,
    ],
  ])(
    "discloses %s as baselineSampleSize %s",
    async (_label, sampleRowCount, windowRowCount, expected) => {
      const db = makeFakeDb({
        cohortRows: [row({ id: "s1" })],
        baselineRows: Array.from({ length: sampleRowCount }, (_, i) =>
          row({ id: `b${i}` })
        ),
        baselineSum: {
          linesAdded: 10,
          linesRemoved: 0,
          estimatedCost: 1,
          inputTokens: 1n,
          outputTokens: 1n,
        },
        baselineCostCoverage: {
          rowCount: windowRowCount,
          pricedRows: windowRowCount,
        },
      });

      const result = await computeCohortPerformance(db, ORG, ["s1"], {
        cohortSampled: false,
      });

      expect(result.baselineSampleSize).toBe(expected);
    }
  );

  it("declares no sample when the comparator read returned nothing", async () => {
    const db = makeFakeDb({
      cohortRows: [row({ id: "s1" })],
      baselineRows: [],
      baselineSum: {
        linesAdded: 10,
        linesRemoved: 0,
        estimatedCost: 1,
        inputTokens: 1n,
        outputTokens: 1n,
      },
      baselineCostCoverage: { rowCount: 5, pricedRows: 5 },
    });

    const result = await computeCohortPerformance(db, ORG, ["s1"], {
      cohortSampled: false,
    });

    expect(result.baselineSampleSize).toBeNull();
  });
});

function sessionId(index: number): string {
  return `s${String(index).padStart(6, "0")}`;
}

import { withDb } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import {
  INCOMPLETE_INVOCATION_GENERATION_DELETE_BATCH_SIZE,
  sessionRetentionService,
} from "./retention-service";

vi.mock("@repo/aws/transcript-storage", () => ({
  deleteTranscriptObjects: vi.fn(),
}));

const SWEEP_NOW = new Date("2026-06-26T00:00:00.000Z");

const CORPUS = INCOMPLETE_INVOCATION_GENERATION_DELETE_BATCH_SIZE * 2 + 50;

const TIE_BUCKETS = 3;

const MAX_SWEEP_ITERATIONS = 50;

type FakeGenerationRow = {
  id: string;
  updatedAt: Date;
  activeAt: Date | null;
  completedAt: Date | null;
};

function buildCorpus(): FakeGenerationRow[] {
  const rows: FakeGenerationRow[] = [];
  for (let index = 0; index < CORPUS; index++) {
    rows.push({
      id: `gen-${String(index).padStart(4, "0")}`,
      updatedAt: new Date(
        SWEEP_NOW.getTime() -
          (index % TIE_BUCKETS) * 60 * 60 * 1000 -
          48 * 3600 * 1000
      ),
      activeAt: null,
      completedAt: null,
    });
  }
  return rows;
}

type FakeFindManyArgs = {
  where: { updatedAt: { lt: Date } };
  orderBy: Record<string, "asc" | "desc">[];
  take: number;
};

type FakeDeleteManyArgs = {
  where: { updatedAt: { lt: Date }; id: { in: string[] } };
};

function isEligible(row: FakeGenerationRow, cutoff: Date): boolean {
  return (
    row.activeAt === null &&
    row.completedAt === null &&
    row.updatedAt.getTime() < cutoff.getTime()
  );
}

function createFakeGenerationTable(rows: FakeGenerationRow[]) {
  const served: string[][] = [];
  let call = 0;
  return {
    served,
    findMany: vi.fn((args: FakeFindManyArgs) => {
      const cutoff: Date = args.where.updatedAt.lt;
      const eligible = rows.filter((row) => isEligible(row, cutoff));
      call += 1;
      const hostile = call % 2 === 0 ? [...eligible].reverse() : eligible;
      const orderBy: Record<string, "asc" | "desc">[] = args.orderBy;
      const sorted = [...hostile].sort((left, right) => {
        for (const term of orderBy) {
          const [key, direction] = Object.entries(term)[0] as [
            keyof FakeGenerationRow,
            "asc" | "desc",
          ];
          const leftValue =
            key === "updatedAt" ? left.updatedAt.getTime() : left.id;
          const rightValue =
            key === "updatedAt" ? right.updatedAt.getTime() : right.id;
          if (leftValue < rightValue) {
            return direction === "asc" ? -1 : 1;
          }
          if (leftValue > rightValue) {
            return direction === "asc" ? 1 : -1;
          }
        }
        return 0;
      });
      const page = sorted.slice(0, args.take).map((row) => ({ id: row.id }));
      served.push(page.map((row) => row.id));
      return Promise.resolve(page);
    }),
    deleteMany: vi.fn((args: FakeDeleteManyArgs) => {
      const cutoff: Date = args.where.updatedAt.lt;
      const targets: string[] = args.where.id.in;
      let count = 0;
      for (const id of targets) {
        const index = rows.findIndex((row) => row.id === id);
        if (
          index >= 0 &&
          isEligible(rows[index] as FakeGenerationRow, cutoff)
        ) {
          rows.splice(index, 1);
          count += 1;
        }
      }
      return Promise.resolve({ count });
    }),
  };
}

describe("ISS-9780 — incomplete-generation sweep walk", () => {
  it("deletes every eligible row exactly once across page boundaries, under ties and a mid-walk mutation", async () => {
    const rows = buildCorpus();
    const initialIds = rows.map((row) => row.id);
    const table = createFakeGenerationTable(rows);

    const racedInPage: string[] = [];
    const racedAhead: string[] = [];
    table.findMany.mockImplementation(
      ((original) => async (args: FakeFindManyArgs) => {
        const page = await original(args);
        if (table.served.length === 2) {
          const inPage = page[0]?.id;
          const ahead = rows.find(
            (row) =>
              !page.some((served: { id: string }) => served.id === row.id)
          );
          for (const target of [inPage, ahead?.id]) {
            const row = rows.find((candidate) => candidate.id === target);
            if (row) {
              row.updatedAt = SWEEP_NOW;
            }
          }
          if (inPage) {
            racedInPage.push(inPage);
          }
          if (ahead) {
            racedAhead.push(ahead.id);
          }
        }
        return page;
      })(
        table.findMany.getMockImplementation() as (
          args: FakeFindManyArgs
        ) => Promise<{ id: string }[]>
      )
    );

    let iterations = 0;
    const txSpy = vi
      .spyOn(withDb, "tx")
      .mockImplementation((callback: (tx: never) => unknown) => {
        iterations += 1;
        if (iterations > MAX_SWEEP_ITERATIONS) {
          throw new Error(
            `sweep did not converge within ${MAX_SWEEP_ITERATIONS} transactions — a cursor regression would hang here instead of failing`
          );
        }
        return Promise.resolve(
          callback({
            agentComponentInvocationGeneration: table,
            sessionDetail: { findMany: vi.fn().mockResolvedValue([]) },
          } as never)
        );
      });

    try {
      const result = await sessionRetentionService.runRetentionSweep(
        SWEEP_NOW,
        365
      );
      expect(result.exitCode).toBe(0);
    } finally {
      txSpy.mockRestore();
    }

    expect(racedInPage).toHaveLength(1);
    expect(racedAhead).toHaveLength(1);

    const survivors = rows.map((row) => row.id);
    const deletedIds = initialIds.filter((id) => !survivors.includes(id));

    expect([...deletedIds].sort()).toEqual([...new Set(deletedIds)].sort());
    const expectedDeleted = initialIds
      .filter((id) => !(racedInPage.includes(id) || racedAhead.includes(id)))
      .sort();
    expect([...deletedIds].sort()).toEqual(expectedDeleted);

    expect(survivors.sort()).toEqual([...racedInPage, ...racedAhead].sort());
  });
});

import { SessionOrigin, withDb } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import {
  SESSION_DELETE_BATCH_SIZE,
  sessionRetentionService,
} from "./retention-service";

vi.mock("@repo/aws/transcript-storage", () => ({
  deleteTranscriptObjects: vi.fn(),
}));

const SWEEP_NOW = new Date("2026-06-26T00:00:00.000Z");
const RETENTION_DAYS = 365;

const CORPUS = SESSION_DELETE_BATCH_SIZE * 2 + 50;

const TIE_BUCKETS = 3;

const CONCURRENTLY_REMOVED = 7;

const MAX_SWEEP_ITERATIONS = 50;

type FakeSessionRow = {
  artifactId: string;
  computeTargetId: string;
  externalSessionId: string;
  lastActivityAt: Date;
  origin: string;
};

type OrderTerm = Record<string, "asc" | "desc">;

function buildCorpus(): FakeSessionRow[] {
  const rows: FakeSessionRow[] = [];
  for (let index = 0; index < CORPUS; index++) {
    rows.push({
      artifactId: `artifact-${String(index).padStart(4, "0")}`,
      computeTargetId: `ct-${index % 5}`,
      externalSessionId: `session-${index}`,
      lastActivityAt: new Date(
        SWEEP_NOW.getTime() -
          (RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000 -
          (index % TIE_BUCKETS) * 60 * 60 * 1000
      ),
      origin: SessionOrigin.DESKTOP_SYNC,
    });
  }
  return rows;
}

function isExpired(row: FakeSessionRow, cutoff: Date): boolean {
  return (
    row.origin === SessionOrigin.DESKTOP_SYNC &&
    row.lastActivityAt.getTime() < cutoff.getTime()
  );
}

function orderValue(row: FakeSessionRow, key: string): number | string {
  return key === "lastActivityAt"
    ? row.lastActivityAt.getTime()
    : row.artifactId;
}

function compareByTerms(
  left: FakeSessionRow,
  right: FakeSessionRow,
  terms: readonly OrderTerm[]
): number {
  for (const term of terms) {
    const entry = Object.entries(term)[0];
    if (!entry) {
      continue;
    }
    const [key, direction] = entry as [string, "asc" | "desc"];
    const leftValue = orderValue(left, key);
    const rightValue = orderValue(right, key);
    if (leftValue < rightValue) {
      return direction === "asc" ? -1 : 1;
    }
    if (leftValue > rightValue) {
      return direction === "asc" ? 1 : -1;
    }
  }
  return 0;
}

function createFakeSessionTable(rows: FakeSessionRow[]) {
  const served: string[][] = [];
  const shortfalls: Array<{ candidateCount: number; deleted: number }> = [];
  let call = 0;
  return {
    served,
    shortfalls,
    sessionDetail: {
      findMany: vi.fn(
        (args: {
          where: {
            lastActivityAt?: { lt: Date };
            artifactId?: { in: string[] };
          };
          orderBy?: OrderTerm[];
          take?: number;
        }) => {
          const probedIds = args.where.artifactId?.in;
          if (probedIds) {
            return Promise.resolve(
              rows
                .filter((row) => probedIds.includes(row.artifactId))
                .map((row) => ({ artifactId: row.artifactId }))
            );
          }
          const cutoff = args.where.lastActivityAt?.lt;
          if (!cutoff) {
            throw new Error(
              "fake sessionDetail.findMany got neither the expiry predicate nor a survivors probe — the sweep issues a read this fake does not model, and silently serving it would let the walk assertions below pass against a shape nobody checked"
            );
          }
          const eligible = rows.filter((row) => isExpired(row, cutoff));
          call += 1;
          const hostile = call % 2 === 0 ? [...eligible].reverse() : eligible;
          const sorted = [...hostile].sort((left, right) =>
            compareByTerms(left, right, args.orderBy ?? [])
          );
          const page = sorted.slice(0, args.take);
          served.push(page.map((row) => row.artifactId));
          if (served.length === 1) {
            for (const victim of page.slice(0, CONCURRENTLY_REMOVED)) {
              const index = rows.findIndex(
                (row) => row.artifactId === victim.artifactId
              );
              if (index >= 0) {
                rows.splice(index, 1);
              }
            }
          }
          return Promise.resolve(
            page.map((row) => ({
              artifactId: row.artifactId,
              computeTargetId: row.computeTargetId,
              externalSessionId: row.externalSessionId,
            }))
          );
        }
      ),
    },
    sessionTranscript: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    artifact: {
      deleteMany: vi.fn((args: { where: { id: { in: string[] } } }) => {
        let count = 0;
        for (const id of args.where.id.in) {
          const index = rows.findIndex((row) => row.artifactId === id);
          if (index >= 0) {
            rows.splice(index, 1);
            count += 1;
          }
        }
        const candidateCount = args.where.id.in.length;
        if (count < candidateCount) {
          shortfalls.push({ candidateCount, deleted: count });
        }
        return Promise.resolve({ count });
      }),
    },
    agentComponentInvocationGeneration: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn(),
    },
  };
}

describe("ISS-10164 — expired-session sweep walk", () => {
  it("deletes every expired row exactly once across page boundaries when a concurrent writer shortens a full page", async () => {
    const rows = buildCorpus();
    const initialIds = rows.map((row) => row.artifactId);
    const table = createFakeSessionTable(rows);

    let iterations = 0;
    const txSpy = vi
      .spyOn(withDb, "tx")
      .mockImplementation((callback: (tx: never) => unknown) => {
        iterations += 1;
        if (iterations > MAX_SWEEP_ITERATIONS) {
          throw new Error(
            `sweep did not converge within ${MAX_SWEEP_ITERATIONS} transactions — a walk regression would hang here instead of failing`
          );
        }
        return Promise.resolve(callback(table as never));
      });

    try {
      const result = await sessionRetentionService.runRetentionSweep(
        SWEEP_NOW,
        RETENTION_DAYS
      );
      expect(result.exitCode).toBe(0);
      expect(result.summary).toContain(
        `${CONCURRENTLY_REMOVED} expired session candidate(s) vanished between select and delete`
      );
    } finally {
      txSpy.mockRestore();
    }

    expect(table.shortfalls).toEqual([
      {
        candidateCount: SESSION_DELETE_BATCH_SIZE,
        deleted: SESSION_DELETE_BATCH_SIZE - CONCURRENTLY_REMOVED,
      },
    ]);

    expect(rows).toEqual([]);
    const servedIds = table.served.flat();
    expect([...servedIds].sort()).toEqual([...new Set(servedIds)].sort());
    expect([...servedIds].sort()).toEqual([...initialIds].sort());
  });
});

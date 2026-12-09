import { createHash } from "node:crypto";
import { withDb } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import {
  hasProjectedIndexKeyShape,
  projectIndexKey,
} from "@/lib/index-key-projection";
import {
  backfillOrphanTranscriptsBatch,
  ORPHANED_TRANSCRIPT_WHERE,
  TRANSCRIPT_BACKFILL_BATCH_SIZE,
  transcriptBackfillService,
} from "./backfill-service";

function overLimitSessionId(): string {
  let digest = "iss-8125-backfill";
  let out = "";
  while (out.length < 4096) {
    digest = createHash("sha256").update(digest).digest("hex");
    out += digest;
  }
  return out.slice(0, 4096);
}

function stubWithDb(client: unknown): void {
  vi.mocked(withDb).mockImplementation((fn: (db: never) => unknown) =>
    Promise.resolve(fn(client as never))
  );
}

vi.mock("@repo/database", async (importActual) => {
  const actual = await importActual<typeof import("@repo/database")>();
  return { ...actual, withDb: vi.fn() };
});

describe("ORPHANED_TRANSCRIPT_WHERE", () => {
  it("matches only rows with a null sessionDetailId", () => {
    expect(ORPHANED_TRANSCRIPT_WHERE).toEqual({ sessionDetailId: null });
  });
});

describe("backfillOrphanTranscriptsBatch", () => {
  it("does nothing and reports empty when there are no orphans", async () => {
    const db = {
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([]),
        updateMany: vi.fn(),
      },
      sessionDetail: { findMany: vi.fn() },
    };
    const result = await backfillOrphanTranscriptsBatch(db as never);
    expect(result).toEqual({
      linked: 0,
      unresolved: 0,
      staleParent: 0,
      scanned: 0,
    });
    expect(db.sessionDetail.findMany).not.toHaveBeenCalled();
    expect(db.sessionTranscript.updateMany).not.toHaveBeenCalled();
  });

  it("re-links a fully-uploaded orphan to its session by identity without a new plan/complete", async () => {
    const db = {
      sessionTranscript: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { computeTargetId: "ct1", externalSessionId: "s1" },
          ]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "artifact-1",
            computeTargetId: "ct1",
            externalSessionId: "s1",
          },
        ]),
      },
    };
    const result = await backfillOrphanTranscriptsBatch(db as never);

    expect(db.sessionDetail.findMany).toHaveBeenCalledWith({
      where: {
        OR: [{ computeTargetId: "ct1", externalSessionId: { in: ["s1"] } }],
      },
      select: {
        artifactId: true,
        computeTargetId: true,
        externalSessionId: true,
      },
    });
    expect(db.sessionTranscript.updateMany).toHaveBeenCalledWith({
      where: {
        computeTargetId: "ct1",
        externalSessionId: "s1",
        sessionDetailId: null,
      },
      data: { sessionDetailId: "artifact-1" },
    });
    expect(result).toEqual({
      linked: 1,
      unresolved: 0,
      staleParent: 0,
      scanned: 1,
    });
  });

  it("resolves a full batch of distinct identities with ONE session-detail read", async () => {
    expect(TRANSCRIPT_BACKFILL_BATCH_SIZE).toBe(500);
    const orphans = Array.from({ length: 500 }, (_, i) => ({
      computeTargetId: `ct${i}`,
      externalSessionId: `s${i}`,
    }));
    const db = {
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue(orphans),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      sessionDetail: {
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue(
          orphans.map((orphan, i) => ({
            artifactId: `artifact-${i}`,
            computeTargetId: orphan.computeTargetId,
            externalSessionId: orphan.externalSessionId,
          }))
        ),
      },
    };
    const result = await backfillOrphanTranscriptsBatch(db as never);

    expect(db.sessionDetail.findMany).toHaveBeenCalledTimes(1);
    expect(db.sessionDetail.findFirst).not.toHaveBeenCalled();
    expect(db.sessionDetail.findMany.mock.calls[0]?.[0].where.OR).toHaveLength(
      500
    );
    expect(db.sessionTranscript.updateMany).toHaveBeenCalledTimes(500);
    expect(result).toEqual({
      linked: 500,
      unresolved: 0,
      staleParent: 0,
      scanned: 500,
    });
  });

  it("gives each identity its OWN sessionDetailId, never another identity's", async () => {
    const orphans = Array.from({ length: 3 }, (_, i) => ({
      computeTargetId: `ct${i}`,
      externalSessionId: `s${i}`,
    }));
    const db = {
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue(orphans),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "artifact-2",
            computeTargetId: "ct2",
            externalSessionId: "s2",
          },
          {
            artifactId: "artifact-0",
            computeTargetId: "ct0",
            externalSessionId: "s0",
          },
          {
            artifactId: "artifact-1",
            computeTargetId: "ct1",
            externalSessionId: "s1",
          },
        ]),
      },
    };
    await backfillOrphanTranscriptsBatch(db as never);

    expect(
      db.sessionTranscript.updateMany.mock.calls.map((call) => [
        call[0].where.externalSessionId,
        call[0].data.sessionDetailId,
      ])
    ).toEqual([
      ["s0", "artifact-0"],
      ["s1", "artifact-1"],
      ["s2", "artifact-2"],
    ]);
  });

  it("collapses a session's parent + subagent orphan rows to one identity resolution", async () => {
    const db = {
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([
          { computeTargetId: "ct1", externalSessionId: "s1" },
          { computeTargetId: "ct1", externalSessionId: "s1" },
        ]),
        updateMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "artifact-1",
            computeTargetId: "ct1",
            externalSessionId: "s1",
          },
        ]),
      },
    };
    const result = await backfillOrphanTranscriptsBatch(db as never);

    expect(db.sessionDetail.findMany.mock.calls[0]?.[0].where.OR).toHaveLength(
      1
    );
    expect(db.sessionTranscript.updateMany).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      linked: 2,
      unresolved: 0,
      staleParent: 0,
      scanned: 2,
    });
  });

  it("asks for a PROJECTED stored id as itself, never re-projected", async () => {
    const storedKey = projectIndexKey(overLimitSessionId()).value;
    expect(hasProjectedIndexKeyShape(storedKey)).toBe(true);
    const db = {
      sessionTranscript: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { computeTargetId: "ct1", externalSessionId: storedKey },
          ]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "artifact-1",
            computeTargetId: "ct1",
            externalSessionId: storedKey,
          },
        ]),
      },
    };
    const result = await backfillOrphanTranscriptsBatch(db as never);

    const arm = db.sessionDetail.findMany.mock.calls[0]?.[0].where.OR[0];
    expect(arm.externalSessionId).toEqual({ in: [storedKey] });
    expect(arm.externalSessionId.in).not.toContain(
      projectIndexKey(storedKey).value
    );
    expect(result).toEqual({
      linked: 1,
      unresolved: 0,
      staleParent: 0,
      scanned: 1,
    });
  });

  it("also offers the projected key for a transcript still stored under its raw id", async () => {
    const rawKey = overLimitSessionId();
    const db = {
      sessionTranscript: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { computeTargetId: "ct1", externalSessionId: rawKey },
          ]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "artifact-1",
            computeTargetId: "ct1",
            externalSessionId: projectIndexKey(rawKey).value,
          },
        ]),
      },
    };
    await backfillOrphanTranscriptsBatch(db as never);

    const arm = db.sessionDetail.findMany.mock.calls[0]?.[0].where.OR[0];
    expect(arm.externalSessionId).toEqual({
      in: [rawKey, projectIndexKey(rawKey).value],
    });
  });

  it("defers to the original per-identity read when a SessionDetail exists under BOTH candidate keys", async () => {
    const rawKey = overLimitSessionId();
    const projectedKey = projectIndexKey(rawKey).value;
    const db = {
      sessionTranscript: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { computeTargetId: "ct1", externalSessionId: rawKey },
          ]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "artifact-projected",
            computeTargetId: "ct1",
            externalSessionId: projectedKey,
          },
          {
            artifactId: "artifact-raw",
            computeTargetId: "ct1",
            externalSessionId: rawKey,
          },
        ]),
        findFirst: vi.fn().mockResolvedValue({ artifactId: "artifact-chosen" }),
      },
    };
    await backfillOrphanTranscriptsBatch(db as never);

    expect(db.sessionDetail.findFirst).toHaveBeenCalledWith({
      where: {
        computeTargetId: "ct1",
        externalSessionId: { in: [rawKey, projectedKey] },
      },
      select: { artifactId: true },
    });
    expect(db.sessionTranscript.updateMany).toHaveBeenCalledWith({
      where: {
        computeTargetId: "ct1",
        externalSessionId: rawKey,
        sessionDetailId: null,
      },
      data: { sessionDetailId: "artifact-chosen" },
    });
  });

  it("skips an identity whose SessionDetail was deleted after the batch read, and still links the rest", async () => {
    const foreignKeyViolation = Object.assign(new Error("FK violation"), {
      code: "P2003",
    });
    const db = {
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([
          { computeTargetId: "ct1", externalSessionId: "gone" },
          { computeTargetId: "ct1", externalSessionId: "alive" },
        ]),
        updateMany: vi
          .fn()
          .mockRejectedValueOnce(foreignKeyViolation)
          .mockResolvedValue({ count: 3 }),
      },
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "artifact-gone",
            computeTargetId: "ct1",
            externalSessionId: "gone",
          },
          {
            artifactId: "artifact-alive",
            computeTargetId: "ct1",
            externalSessionId: "alive",
          },
        ]),
      },
    };
    const result = await backfillOrphanTranscriptsBatch(db as never);

    expect(result).toEqual({
      linked: 3,
      unresolved: 0,
      staleParent: 1,
      scanned: 2,
    });
    expect(db.sessionTranscript.updateMany).toHaveBeenCalledTimes(2);
  });

  it("still propagates a write failure that is NOT a foreign-key violation", async () => {
    const db = {
      sessionTranscript: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { computeTargetId: "ct1", externalSessionId: "s1" },
          ]),
        updateMany: vi
          .fn()
          .mockRejectedValue(
            Object.assign(new Error("connection lost"), { code: "P1017" })
          ),
      },
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "artifact-1",
            computeTargetId: "ct1",
            externalSessionId: "s1",
          },
        ]),
      },
    };
    await expect(backfillOrphanTranscriptsBatch(db as never)).rejects.toThrow(
      "connection lost"
    );
  });

  it("leaves an orphan unlinked when its session metadata has not arrived yet", async () => {
    const db = {
      sessionTranscript: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { computeTargetId: "ct1", externalSessionId: "s1" },
          ]),
        updateMany: vi.fn(),
      },
      sessionDetail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const result = await backfillOrphanTranscriptsBatch(db as never);
    expect(db.sessionTranscript.updateMany).not.toHaveBeenCalled();
    expect(result).toEqual({
      linked: 0,
      unresolved: 1,
      staleParent: 0,
      scanned: 1,
    });
  });

  it("counts only the identities the batch read missed as unresolved", async () => {
    const db = {
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([
          { computeTargetId: "ct1", externalSessionId: "s1" },
          { computeTargetId: "ct1", externalSessionId: "s2" },
          { computeTargetId: "ct1", externalSessionId: "s3" },
        ]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "artifact-1",
            computeTargetId: "ct1",
            externalSessionId: "s1",
          },
          {
            artifactId: "artifact-3",
            computeTargetId: "ct1",
            externalSessionId: "s3",
          },
        ]),
      },
    };
    const result = await backfillOrphanTranscriptsBatch(db as never);
    expect(result).toEqual({
      linked: 2,
      unresolved: 1,
      staleParent: 0,
      scanned: 3,
    });
  });
});

describe("transcriptBackfillService.runBackfill", () => {
  it("links an already-orphaned transcript within one cycle and reports the count", async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([{ computeTargetId: "ct1", externalSessionId: "s1" }]);
    const db = {
      sessionTranscript: {
        findMany,
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "artifact-1",
            computeTargetId: "ct1",
            externalSessionId: "s1",
          },
        ]),
      },
    };
    stubWithDb(db);
    const result = await transcriptBackfillService.runBackfill();
    expect(result.exitCode).toBe(0);
    expect(result.linked).toBe(1);
    expect(result.unresolved).toBe(0);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it("stops (does not spin) when every remaining orphan is unresolvable", async () => {
    const orphans = Array.from(
      { length: TRANSCRIPT_BACKFILL_BATCH_SIZE },
      (_, i) => ({ computeTargetId: `ct${i}`, externalSessionId: `s${i}` })
    );
    const findMany = vi.fn().mockResolvedValue(orphans);
    const db = {
      sessionTranscript: { findMany, updateMany: vi.fn() },
      sessionDetail: { findMany: vi.fn().mockResolvedValue([]) },
    };
    stubWithDb(db);
    const result = await transcriptBackfillService.runBackfill();
    expect(result.exitCode).toBe(0);
    expect(result.linked).toBe(0);
    expect(result.unresolved).toBe(TRANSCRIPT_BACKFILL_BATCH_SIZE);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it("reports a session deleted mid-run without failing the sweep or losing the links it committed", async () => {
    const foreignKeyViolation = Object.assign(new Error("FK violation"), {
      code: "P2003",
    });
    const db = {
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([
          { computeTargetId: "ct1", externalSessionId: "gone" },
          { computeTargetId: "ct1", externalSessionId: "alive" },
        ]),
        updateMany: vi
          .fn()
          .mockRejectedValueOnce(foreignKeyViolation)
          .mockResolvedValue({ count: 2 }),
      },
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            artifactId: "artifact-gone",
            computeTargetId: "ct1",
            externalSessionId: "gone",
          },
          {
            artifactId: "artifact-alive",
            computeTargetId: "ct1",
            externalSessionId: "alive",
          },
        ]),
      },
    };
    stubWithDb(db);
    const result = await transcriptBackfillService.runBackfill();
    expect(result.exitCode).toBe(0);
    expect(result.linked).toBe(2);
    expect(result.unresolved).toBe(0);
    expect(result.staleParent).toBe(1);
  });

  it("returns exitCode 1 and does not throw when a batch errors", async () => {
    vi.mocked(withDb).mockRejectedValue(new Error("db down"));
    const result = await transcriptBackfillService.runBackfill();
    expect(result.exitCode).toBe(1);
    expect(result.linked).toBe(0);
  });
});

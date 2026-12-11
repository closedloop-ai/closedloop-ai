import { SessionOrigin, withDb } from "@repo/database";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FALLBACK_PHANTOM_SESSION_AGE_HOURS,
  getPhantomSessionAgeHours,
  phantomCutoff,
  phantomRetentionService,
  phantomSessionWhere,
  purgePhantomSessionsBatch,
} from "./phantom-retention-service";
import {
  SESSION_HAS_PR_WHERE,
  SESSION_IDLE_WHERE,
} from "./service/query-builder";

const mocks = vi.hoisted(() => ({
  deleteTranscriptObjects: vi.fn(),
}));

vi.mock("@repo/aws/transcript-storage", () => ({
  deleteTranscriptObjects: mocks.deleteTranscriptObjects,
}));

describe("getPhantomSessionAgeHours", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("falls back when unset", () => {
    vi.stubEnv("PHANTOM_SESSION_AGE_HOURS", undefined);
    expect(getPhantomSessionAgeHours()).toBe(
      FALLBACK_PHANTOM_SESSION_AGE_HOURS
    );
  });

  it("falls back on empty, non-numeric, or non-positive values", () => {
    for (const raw of ["", "abc", "0", "-5"]) {
      vi.stubEnv("PHANTOM_SESSION_AGE_HOURS", raw);
      expect(getPhantomSessionAgeHours()).toBe(
        FALLBACK_PHANTOM_SESSION_AGE_HOURS
      );
    }
  });

  it("uses a positive numeric override", () => {
    vi.stubEnv("PHANTOM_SESSION_AGE_HOURS", "6");
    expect(getPhantomSessionAgeHours()).toBe(6);
  });
});

describe("phantomCutoff", () => {
  it("subtracts the window in hours from now", () => {
    const now = new Date("2026-06-26T12:00:00.000Z");
    expect(phantomCutoff(now, 24).toISOString()).toBe(
      "2026-06-25T12:00:00.000Z"
    );
  });
});

describe("phantomSessionWhere", () => {
  const cutoff = new Date("2026-06-01T00:00:00.000Z");

  it("requires idle AND aged AND no-PR AND no pending chunk AND desktop-sync origin", () => {
    const where = phantomSessionWhere(cutoff, null);
    expect(where.origin).toBe(SessionOrigin.DESKTOP_SYNC);
    expect(where.AND).toContainEqual(SESSION_IDLE_WHERE);
    expect(where.AND).toContainEqual({ NOT: SESSION_HAS_PR_WHERE });
    expect(where.AND).toContainEqual({ lastActivityAt: { lt: cutoff } });
    expect(where.AND).toContainEqual({ pendingChunkRevision: null });
    expect(where.AND).toContainEqual({ invocationGenerations: { none: {} } });
    expect(where.artifact).toBeUndefined();
  });

  it("adds an org scope when orgId is provided", () => {
    const where = phantomSessionWhere(cutoff, "org-1");
    expect(where.artifact).toEqual({ is: { organizationId: "org-1" } });
  });
});

describe("purgePhantomSessionsBatch", () => {
  const cutoff = new Date("2026-06-01T00:00:00.000Z");

  it("skips the delete and returns no keys when nothing is a phantom", async () => {
    const db = {
      sessionDetail: { findMany: vi.fn().mockResolvedValue([]) },
      sessionTranscript: { findMany: vi.fn(), deleteMany: vi.fn() },
      artifact: { deleteMany: vi.fn() },
    };
    const result = await purgePhantomSessionsBatch(db as never, cutoff, null);
    expect(result).toEqual({
      candidateCount: 0,
      deleted: 0,
      deletedSessionIds: [],
      deletedSessionIdsComplete: true,
      transcriptKeys: [],
    });
    expect(db.artifact.deleteMany).not.toHaveBeenCalled();
    expect(db.sessionTranscript.findMany).not.toHaveBeenCalled();
    expect(db.sessionTranscript.deleteMany).not.toHaveBeenCalled();
  });

  it("selects phantoms via phantomSessionWhere, then deletes their artifacts and reclaims transcript keys", async () => {
    const db = {
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          { artifactId: "a1", computeTargetId: "ct1", externalSessionId: "s1" },
          { artifactId: "a2", computeTargetId: "ct2", externalSessionId: "s2" },
        ]),
      },
      sessionTranscript: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { objectStorageKey: "transcripts/a1/main" },
            { objectStorageKey: "" },
          ]),
        deleteMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
      artifact: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
    };
    const result = await purgePhantomSessionsBatch(
      db as never,
      cutoff,
      null,
      10
    );
    expect(result).toEqual({
      candidateCount: 2,
      deleted: 2,
      deletedSessionIds: ["a1", "a2"],
      deletedSessionIdsComplete: true,
      transcriptKeys: ["transcripts/a1/main"],
    });
    expect(db.sessionDetail.findMany).toHaveBeenCalledWith({
      where: phantomSessionWhere(cutoff, null),
      select: {
        artifactId: true,
        computeTargetId: true,
        externalSessionId: true,
      },
      orderBy: [{ lastActivityAt: "asc" }, { artifactId: "asc" }],
      take: 10,
    });
    const identityWhere = {
      OR: [
        { computeTargetId: "ct1", externalSessionId: { in: ["s1"] } },
        { computeTargetId: "ct2", externalSessionId: { in: ["s2"] } },
      ],
    };
    expect(db.sessionTranscript.deleteMany).toHaveBeenCalledWith({
      where: identityWhere,
    });
    expect(db.artifact.deleteMany).toHaveBeenCalledWith({
      where: {
        id: { in: ["a1", "a2"] },
        session: { is: { pendingChunkRevision: null } },
      },
    });
    expect(
      db.sessionTranscript.deleteMany.mock.invocationCallOrder[0]
    ).toBeGreaterThan(db.artifact.deleteMany.mock.invocationCallOrder[0]);
  });

  it("reclaims transcripts only for the rows the delete actually removed", async () => {
    const phantoms = [
      { artifactId: "a1", computeTargetId: "ct1", externalSessionId: "s1" },
      { artifactId: "a2", computeTargetId: "ct2", externalSessionId: "s2" },
    ];
    const db = {
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce(phantoms)
          .mockResolvedValueOnce([{ artifactId: "a2" }]),
      },
      sessionTranscript: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ objectStorageKey: "transcripts/a1/main" }]),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      artifact: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };

    const result = await purgePhantomSessionsBatch(db as never, cutoff, null);

    expect(result).toEqual({
      candidateCount: 2,
      deleted: 1,
      deletedSessionIds: [],
      deletedSessionIdsComplete: false,
      transcriptKeys: ["transcripts/a1/main"],
    });
    const identityWhere = {
      OR: [{ computeTargetId: "ct1", externalSessionId: { in: ["s1"] } }],
    };
    expect(db.sessionTranscript.findMany).toHaveBeenCalledWith({
      where: identityWhere,
      select: { objectStorageKey: true },
    });
    expect(db.sessionTranscript.deleteMany).toHaveBeenCalledWith({
      where: identityWhere,
    });
  });

  it("purges no transcripts when the delete removed nothing", async () => {
    const phantoms = [
      { artifactId: "a1", computeTargetId: "ct1", externalSessionId: "s1" },
    ];
    const db = {
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce(phantoms)
          .mockResolvedValueOnce([{ artifactId: "a1" }]),
      },
      sessionTranscript: {
        findMany: vi.fn(),
        deleteMany: vi.fn(),
      },
      artifact: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    };

    const result = await purgePhantomSessionsBatch(db as never, cutoff, null);

    expect(result).toEqual({
      candidateCount: 1,
      deleted: 0,
      deletedSessionIds: [],
      deletedSessionIdsComplete: false,
      transcriptKeys: [],
    });
    expect(db.sessionTranscript.findMany).not.toHaveBeenCalled();
    expect(db.sessionTranscript.deleteMany).not.toHaveBeenCalled();
  });

  it("does not claim selected ids when the delete count cannot prove which rows were deleted", async () => {
    const db = {
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            {
              artifactId: "a1",
              computeTargetId: "ct1",
              externalSessionId: "s1",
            },
            {
              artifactId: "a2",
              computeTargetId: "ct2",
              externalSessionId: "s2",
            },
          ])
          .mockResolvedValueOnce([]),
      },
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      artifact: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };

    const result = await purgePhantomSessionsBatch(db as never, cutoff, null);

    expect(result).toMatchObject({
      deleted: 1,
      deletedSessionIds: [],
      deletedSessionIdsComplete: false,
    });
  });
});

describe("phantomRetentionService", () => {
  afterEach(() => {
    mocks.deleteTranscriptObjects.mockReset();
  });

  it("re-finds candidates inside each delete transaction (late-chunk safety)", async () => {
    const now = new Date("2026-06-26T00:00:00.000Z");
    let findCall = 0;
    const db = {
      sessionDetail: {
        findMany: vi.fn().mockImplementation(() => {
          findCall += 1;
          return Promise.resolve(
            findCall === 1
              ? Array.from({ length: 500 }, (_, i) => ({
                  artifactId: `a${i}`,
                  computeTargetId: `ct${i}`,
                  externalSessionId: `s${i}`,
                }))
              : []
          );
        }),
      },
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      artifact: { deleteMany: vi.fn().mockResolvedValue({ count: 500 }) },
    };
    const txSpy = vi
      .spyOn(withDb, "tx")
      .mockImplementation((callback: (tx: never) => unknown) =>
        Promise.resolve(callback(db as never))
      );

    try {
      const result = await phantomRetentionService.runPhantomSweep(now, 24);
      expect(result.exitCode).toBe(0);
      expect(result.deleted).toBe(500);
      expect(result.deletedSessionIds).toEqual(
        Array.from({ length: 100 }, (_, i) => `a${i}`)
      );
      expect(result.deletedSessionIdsComplete).toBe(false);
      expect(db.sessionDetail.findMany).toHaveBeenCalledTimes(2);
    } finally {
      txSpy.mockRestore();
    }
  });

  it("keeps sweeping when a full batch deletes short of its candidate count", async () => {
    const now = new Date("2026-06-26T00:00:00.000Z");
    const db = createShortDeleteSweepDb();
    const txSpy = vi
      .spyOn(withDb, "tx")
      .mockImplementation((callback: (tx: never) => unknown) =>
        Promise.resolve(callback(db as never))
      );

    try {
      const result = await phantomRetentionService.runPhantomSweep(now, 24);
      expect(result.exitCode).toBe(0);
      expect(result.deleted).toBe(500);
      expect(db.artifact.deleteMany).toHaveBeenCalledTimes(2);
    } finally {
      txSpy.mockRestore();
    }
  });

  it("reports spared candidates as a counted shortfall, not an inference", async () => {
    const now = new Date("2026-06-26T00:00:00.000Z");
    const db = createShortDeleteSweepDb();
    const txSpy = vi
      .spyOn(withDb, "tx")
      .mockImplementation((callback: (tx: never) => unknown) =>
        Promise.resolve(callback(db as never))
      );

    try {
      const result = await phantomRetentionService.runPhantomSweep(now, 24);
      expect(result.spared).toBe(1);
      expect(result.deleted).toBe(500);
    } finally {
      txSpy.mockRestore();
    }
  });

  it("purges reclaimed transcript S3 objects after a batch commits", async () => {
    const now = new Date("2026-06-26T00:00:00.000Z");
    const db = {
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            {
              artifactId: "a1",
              computeTargetId: "ct1",
              externalSessionId: "s1",
            },
          ])
          .mockResolvedValue([]),
      },
      sessionTranscript: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ objectStorageKey: "transcripts/a1/main" }]),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      artifact: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    const txSpy = vi
      .spyOn(withDb, "tx")
      .mockImplementation((callback: (tx: never) => unknown) =>
        Promise.resolve(callback(db as never))
      );

    try {
      const result = await phantomRetentionService.runPhantomSweep(now, 24);
      expect(result.exitCode).toBe(0);
      expect(result.deleted).toBe(1);
      expect(result.deletedSessionIds).toEqual(["a1"]);
      expect(result.deletedSessionIdsComplete).toBe(true);
      expect(mocks.deleteTranscriptObjects).toHaveBeenCalledWith([
        "transcripts/a1/main",
      ]);
    } finally {
      txSpy.mockRestore();
    }
  });

  it("returns exitCode 1 when the sweep errors", async () => {
    const now = new Date("2026-06-26T00:00:00.000Z");
    const txSpy = vi
      .spyOn(withDb, "tx")
      .mockRejectedValue(new Error("db down"));
    try {
      const result = await phantomRetentionService.runPhantomSweep(now, 24);
      expect(result.exitCode).toBe(1);
      expect(result.deleted).toBe(0);
      expect(result.deletedSessionIds).toEqual([]);
      expect(result.deletedSessionIdsComplete).toBe(true);
      expect(result.summary).toContain("Phantom session sweep failed");
    } finally {
      txSpy.mockRestore();
    }
  });

  it("preserves committed deletion evidence when a later batch errors", async () => {
    const now = new Date("2026-06-26T00:00:00.000Z");
    const db = {
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue(
          Array.from({ length: 500 }, (_, i) => ({
            artifactId: `a${i}`,
            computeTargetId: `ct${i}`,
            externalSessionId: `s${i}`,
          }))
        ),
      },
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      artifact: { deleteMany: vi.fn().mockResolvedValue({ count: 500 }) },
    };
    const txSpy = vi
      .spyOn(withDb, "tx")
      .mockImplementationOnce((callback: (tx: never) => unknown) =>
        Promise.resolve(callback(db as never))
      )
      .mockRejectedValueOnce(new Error("second batch failed"));

    try {
      const result = await phantomRetentionService.runPhantomSweep(now, 24);
      expect(result.exitCode).toBe(1);
      expect(result.deleted).toBe(500);
      expect(result.deletedSessionIds).toEqual(
        Array.from({ length: 100 }, (_, i) => `a${i}`)
      );
      expect(result.deletedSessionIdsComplete).toBe(false);
      expect(result.summary).toContain("failed after deleting 500");
    } finally {
      txSpy.mockRestore();
    }
  });
});

function createShortDeleteSweepDb() {
  const fullBatch = Array.from({ length: 500 }, (_, i) => ({
    artifactId: `a${i}`,
    computeTargetId: `ct${i}`,
    externalSessionId: `s${i}`,
  }));
  return {
    sessionDetail: {
      findMany: vi
        .fn()
        .mockResolvedValueOnce(fullBatch)
        .mockResolvedValueOnce([{ artifactId: "a499" }])
        .mockResolvedValueOnce([
          {
            artifactId: "b1",
            computeTargetId: "ctb1",
            externalSessionId: "sb1",
          },
        ]),
    },
    sessionTranscript: {
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    artifact: {
      deleteMany: vi
        .fn()
        .mockResolvedValueOnce({ count: 499 })
        .mockResolvedValueOnce({ count: 1 }),
    },
  };
}

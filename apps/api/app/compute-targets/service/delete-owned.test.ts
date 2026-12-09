import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  deleteTranscriptObjects: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
}));

vi.mock("@repo/aws/transcript-storage", () => ({
  deleteTranscriptObjects: mocks.deleteTranscriptObjects,
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, warn: vi.fn(), info: vi.fn() },
}));

import { computeTargetsService } from "../service";

function installDb(db: unknown) {
  const dbWithDefaults =
    typeof db === "object" && db !== null
      ? {
          $queryRaw: ownedTargetLockQuery(),
          ...db,
        }
      : db;
  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(dbWithDefaults)
  );
  mocks.withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(dbWithDefaults)
  );
}

describe("computeTargetsService deleteOwned", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("deletes session transcripts before the compute target", async () => {
    const artifactDeleteMany = vi.fn().mockResolvedValue({ count: 2 });
    const transcriptFindMany = vi.fn().mockResolvedValue([]);
    const transcriptDeleteMany = vi.fn().mockResolvedValue({ count: 3 });
    const targetDeleteMany = vi.fn().mockResolvedValue({ count: 1 });
    installDb({
      computeTarget: {
        deleteMany: targetDeleteMany,
      },
      artifact: {
        deleteMany: artifactDeleteMany,
      },
      sessionTranscript: {
        findMany: transcriptFindMany,
        deleteMany: transcriptDeleteMany,
      },
    });

    const deleted = await computeTargetsService.deleteOwned(
      "target-1",
      "org-1",
      "user-1"
    );

    expect(deleted).toBe(true);
    expect(transcriptDeleteMany).toHaveBeenCalledWith({
      where: { computeTargetId: "target-1" },
    });
    expect(transcriptDeleteMany.mock.invocationCallOrder[0]).toBeLessThan(
      targetDeleteMany.mock.invocationCallOrder[0]
    );
  });

  it("purges the collected transcript objects after the rows are deleted", async () => {
    const transcriptFindMany = vi
      .fn()
      .mockResolvedValue([
        { objectStorageKey: "transcripts/org-1/a.jsonl" },
        { objectStorageKey: "transcripts/org-1/b.jsonl" },
        { objectStorageKey: "" },
      ]);
    const transcriptDeleteMany = vi.fn().mockResolvedValue({ count: 3 });
    const targetDeleteMany = vi.fn().mockResolvedValue({ count: 1 });
    mocks.deleteTranscriptObjects.mockResolvedValue(undefined);
    installDb({
      computeTarget: {
        deleteMany: targetDeleteMany,
      },
      artifact: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      sessionTranscript: {
        findMany: transcriptFindMany,
        deleteMany: transcriptDeleteMany,
      },
    });

    const deleted = await computeTargetsService.deleteOwned(
      "target-1",
      "org-1",
      "user-1"
    );

    expect(deleted).toBe(true);
    expect(transcriptFindMany).toHaveBeenCalledWith({
      where: { computeTargetId: "target-1" },
      select: { objectStorageKey: true },
    });
    expect(transcriptFindMany.mock.invocationCallOrder[0]).toBeLessThan(
      transcriptDeleteMany.mock.invocationCallOrder[0]
    );
    expect(mocks.deleteTranscriptObjects).toHaveBeenCalledTimes(1);
    expect(mocks.deleteTranscriptObjects).toHaveBeenCalledWith([
      "transcripts/org-1/a.jsonl",
      "transcripts/org-1/b.jsonl",
    ]);
  });

  it("does not purge transcript objects when there are none", async () => {
    installDb({
      computeTarget: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      artifact: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    });

    const deleted = await computeTargetsService.deleteOwned(
      "target-1",
      "org-1",
      "user-1"
    );

    expect(deleted).toBe(true);
    expect(mocks.deleteTranscriptObjects).not.toHaveBeenCalled();
  });

  it("still reports success and logs the orphaned keys when the object purge fails", async () => {
    mocks.deleteTranscriptObjects.mockRejectedValue(new Error("s3 down"));
    installDb({
      computeTarget: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      artifact: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      sessionTranscript: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { objectStorageKey: "transcripts/org-1/a.jsonl" },
          ]),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    });

    const deleted = await computeTargetsService.deleteOwned(
      "target-1",
      "org-1",
      "user-1"
    );

    expect(deleted).toBe(true);
    expect(mocks.logError).toHaveBeenCalledTimes(1);
    expect(mocks.logError.mock.calls[0][1]).toMatchObject({
      computeTargetId: "target-1",
      objectStorageKeys: ["transcripts/org-1/a.jsonl"],
    });
  });

  it("does not purge transcript objects when the target row was not deleted", async () => {
    installDb({
      computeTarget: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      artifact: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
      sessionTranscript: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { objectStorageKey: "transcripts/org-1/a.jsonl" },
          ]),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    });

    const deleted = await computeTargetsService.deleteOwned(
      "target-1",
      "org-1",
      "user-1"
    );

    expect(deleted).toBe(false);
    expect(mocks.deleteTranscriptObjects).not.toHaveBeenCalled();
  });

  it.each([
    { case: "another organization", organizationId: "org-2", userId: "user-1" },
    { case: "another user", organizationId: "org-1", userId: "user-2" },
  ])(
    "returns false without deleting when the caller is $case",
    async ({ organizationId, userId }) => {
      const artifactDeleteMany = vi.fn();
      const transcriptFindMany = vi.fn();
      const transcriptDeleteMany = vi.fn();
      const targetDeleteMany = vi.fn();
      installDb({
        computeTarget: {
          deleteMany: targetDeleteMany,
        },
        artifact: {
          deleteMany: artifactDeleteMany,
        },
        sessionTranscript: {
          findMany: transcriptFindMany,
          deleteMany: transcriptDeleteMany,
        },
      });

      const deleted = await computeTargetsService.deleteOwned(
        "target-1",
        organizationId,
        userId
      );

      expect(deleted).toBe(false);
      expect(artifactDeleteMany).not.toHaveBeenCalled();
      expect(transcriptFindMany).not.toHaveBeenCalled();
      expect(transcriptDeleteMany).not.toHaveBeenCalled();
      expect(targetDeleteMany).not.toHaveBeenCalled();
      expect(mocks.deleteTranscriptObjects).not.toHaveBeenCalled();
    }
  );

  it("locks the target row before any delete inside the transaction", async () => {
    const lock = ownedTargetLockQuery();
    const artifactDeleteMany = vi.fn().mockResolvedValue({ count: 0 });
    const targetDeleteMany = vi.fn().mockResolvedValue({ count: 1 });
    installDb({
      $queryRaw: lock,
      computeTarget: {
        deleteMany: targetDeleteMany,
      },
      artifact: { deleteMany: artifactDeleteMany },
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    });

    await computeTargetsService.deleteOwned("target-1", "org-1", "user-1");

    expect(lock).toHaveBeenCalledTimes(1);
    expect(lock.mock.calls[0][0].join("")).toContain("FOR UPDATE");
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(
      artifactDeleteMany.mock.invocationCallOrder[0]
    );
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(
      targetDeleteMany.mock.invocationCallOrder[0]
    );
  });
});

const OWNED_TARGET_ROW: Readonly<Record<string, string>> = {
  id: "target-1",
  organization_id: "org-1",
  user_id: "user-1",
};

const EQUALITY_PREDICATE_COLUMN = /"(\w+)" = $/;

function ownedTargetLockQuery() {
  return vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
    const matches = values.every((value, index) => {
      const column = EQUALITY_PREDICATE_COLUMN.exec(strings[index] ?? "")?.[1];
      if (column === undefined || !(column in OWNED_TARGET_ROW)) {
        throw new Error(`unexpected lock predicate before value ${index}`);
      }
      return OWNED_TARGET_ROW[column] === value;
    });
    return Promise.resolve(matches ? [{ id: OWNED_TARGET_ROW.id }] : []);
  });
}

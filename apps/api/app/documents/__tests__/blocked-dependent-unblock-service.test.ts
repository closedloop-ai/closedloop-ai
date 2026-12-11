import { IssueStatus } from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";

const captureAutomatedUnblock = vi.hoisted(() => vi.fn());
const withDbMock = vi.hoisted(() => vi.fn());
const withDbTx = vi.hoisted(() => vi.fn());

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: Object.assign(withDbMock, { tx: withDbTx }),
}));
vi.mock("@/lib/artifact-activity-capture", () => ({
  captureAutomatedUnblock: (...args: unknown[]) =>
    captureAutomatedUnblock(...args),
}));
vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import {
  blockedDependentUnblockService,
  UNBLOCK_CANDIDATE_CHUNK_SIZE,
} from "../blocked-dependent-unblock-service";

const ORG = "org-1";
const BLOCKER = "blocker-1";
const DEPENDENT = "dependent-1";
const OTHER_DEPENDENT = "dependent-2";

function txDouble(resolved: string[], written: string[]) {
  return {
    artifact: {
      findMany: vi
        .fn()
        .mockResolvedValueOnce([
          { id: BLOCKER, subtype: "FEATURE", status: IssueStatus.Done },
        ])
        .mockResolvedValueOnce(
          resolved.map((id) => ({ id, subtype: "FEATURE" }))
        )
        .mockResolvedValue([
          { id: BLOCKER, subtype: "FEATURE", status: IssueStatus.Done },
        ]),
      updateManyAndReturn: vi
        .fn()
        .mockResolvedValue(written.map((id) => ({ id }))),
    },
    artifactLink: {
      findMany: vi
        .fn()
        .mockResolvedValueOnce(resolved.map((id) => ({ targetId: id })))
        .mockResolvedValue(
          resolved.map((id) => ({ targetId: id, sourceId: BLOCKER }))
        ),
    },
  };
}

function wireDb(tx: ReturnType<typeof txDouble>) {
  withDbMock.mockImplementation((fn: (db: unknown) => unknown) => fn(tx));
  withDbTx.mockImplementation((fn: (t: unknown) => unknown) => fn(tx));
}

function wireChunkFailure(
  tx: ReturnType<typeof txDouble>,
  firstWrittenId: string
) {
  wireDb(tx);
  tx.artifact.updateManyAndReturn
    .mockResolvedValueOnce([{ id: firstWrittenId }])
    .mockRejectedValueOnce(new Error("chunk 2 died"));
}

describe("resolveBlocksForChangedArtifacts partial commits", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports and audits the chunks that committed before a later chunk failed", async () => {
    const chunkIds = Array.from(
      { length: UNBLOCK_CANDIDATE_CHUNK_SIZE + 1 },
      (_, index) => `dependent-${index}`
    );
    const tx = txDouble([chunkIds[0] as string], [chunkIds[0] as string]);
    const terminalBlocker = {
      id: BLOCKER,
      subtype: "FEATURE",
      status: IssueStatus.Done,
    };
    tx.artifact.findMany.mockReset();
    tx.artifact.findMany
      .mockResolvedValueOnce([terminalBlocker])
      .mockResolvedValueOnce([
        { id: chunkIds[0] as string, subtype: "FEATURE" },
      ])
      .mockResolvedValueOnce([terminalBlocker])
      .mockResolvedValueOnce([
        { id: chunkIds.at(-1) as string, subtype: "FEATURE" },
      ])
      .mockResolvedValueOnce([terminalBlocker]);
    tx.artifactLink.findMany.mockReset();
    tx.artifactLink.findMany
      .mockResolvedValueOnce(chunkIds.map((id) => ({ targetId: id })))
      .mockResolvedValueOnce([
        { targetId: chunkIds[0] as string, sourceId: BLOCKER },
      ])
      .mockResolvedValueOnce([
        { targetId: chunkIds.at(-1) as string, sourceId: BLOCKER },
      ]);
    wireChunkFailure(tx, chunkIds[0] as string);

    const outcome =
      await blockedDependentUnblockService.resolveBlocksForChangedArtifacts({
        organizationId: ORG,
        changedArtifactIds: [BLOCKER],
      });

    expect(tx.artifact.updateManyAndReturn).toHaveBeenCalledTimes(2);
    expect(withDbTx).toHaveBeenCalledTimes(2);
    expect(withDbTx).toHaveBeenNthCalledWith(1, expect.any(Function), {
      timeout: 30_000,
    });
    expect(withDbTx).toHaveBeenNthCalledWith(2, expect.any(Function), {
      timeout: 30_000,
    });
    expect(tx.artifact.findMany).toHaveBeenNthCalledWith(2, {
      where: {
        organizationId: ORG,
        id: { in: chunkIds.slice(0, UNBLOCK_CANDIDATE_CHUNK_SIZE) },
        status: IssueStatus.Blocked,
      },
      select: { id: true, subtype: true },
    });
    expect(tx.artifact.findMany).toHaveBeenNthCalledWith(4, {
      where: {
        organizationId: ORG,
        id: { in: [chunkIds.at(-1)] },
        status: IssueStatus.Blocked,
      },
      select: { id: true, subtype: true },
    });
    expect(outcome.unblockedIds).toEqual([chunkIds[0]]);
    expect(captureAutomatedUnblock).toHaveBeenCalledTimes(1);
    expect(captureAutomatedUnblock).toHaveBeenCalledWith({
      tx,
      organizationId: ORG,
      changes: [
        {
          artifactId: chunkIds[0],
          before: IssueStatus.Blocked,
          after: IssueStatus.Todo,
        },
      ],
    });
  });
});

describe("resolveBlocksForChangedArtifacts failure isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("swallows a database failure instead of failing the write that already committed", async () => {
    withDbMock.mockRejectedValue(new Error("connection reset"));
    withDbTx.mockRejectedValue(new Error("connection reset"));

    const outcome =
      await blockedDependentUnblockService.resolveBlocksForChangedArtifacts({
        organizationId: ORG,
        changedArtifactIds: [BLOCKER],
      });

    expect(outcome).toEqual({ resolvedIds: [], unblockedIds: [] });
    expect(captureAutomatedUnblock).not.toHaveBeenCalled();
  });

  it("does not report or audit a guarded write when its response fails", async () => {
    const tx = txDouble([DEPENDENT], [DEPENDENT]);
    wireDb(tx);
    let call = 0;
    withDbMock.mockImplementation(async (fn: (db: unknown) => unknown) => {
      call += 1;
      const result = await fn(tx);
      if (call === 3) {
        throw new Error("write response failed");
      }
      return result;
    });

    const outcome =
      await blockedDependentUnblockService.resolveBlocksForChangedArtifacts({
        organizationId: ORG,
        changedArtifactIds: [BLOCKER],
      });

    expect(outcome).toEqual({ resolvedIds: [], unblockedIds: [] });
    expect(captureAutomatedUnblock).not.toHaveBeenCalled();
  });
});

describe("resolveBlocksForChangedArtifacts concurrent-write guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("records the audit row for what was WRITTEN, not for what was resolved", async () => {
    wireDb(txDouble([DEPENDENT], []));

    const outcome =
      await blockedDependentUnblockService.resolveBlocksForChangedArtifacts({
        organizationId: ORG,
        changedArtifactIds: [BLOCKER],
      });

    expect(outcome.resolvedIds).toEqual([DEPENDENT]);
    expect(outcome.unblockedIds).toEqual([]);
    expect(captureAutomatedUnblock).not.toHaveBeenCalled();
  });

  it("records only the WRITTEN subset when the update lands part of the batch", async () => {
    const tx = txDouble([DEPENDENT, OTHER_DEPENDENT], [OTHER_DEPENDENT]);
    wireDb(tx);

    const outcome =
      await blockedDependentUnblockService.resolveBlocksForChangedArtifacts({
        organizationId: ORG,
        changedArtifactIds: [BLOCKER],
      });

    expect(outcome.resolvedIds).toEqual([DEPENDENT, OTHER_DEPENDENT]);
    expect(outcome.unblockedIds).toEqual([OTHER_DEPENDENT]);
    expect(captureAutomatedUnblock).toHaveBeenCalledTimes(1);
    expect(captureAutomatedUnblock).toHaveBeenCalledWith({
      tx,
      organizationId: ORG,
      changes: [
        {
          artifactId: OTHER_DEPENDENT,
          before: IssueStatus.Blocked,
          after: IssueStatus.Todo,
        },
      ],
    });
  });

  it("records the audit row when the update did land", async () => {
    const tx = txDouble([DEPENDENT], [DEPENDENT]);
    wireDb(tx);

    const outcome =
      await blockedDependentUnblockService.resolveBlocksForChangedArtifacts({
        organizationId: ORG,
        changedArtifactIds: [BLOCKER],
      });

    expect(outcome.unblockedIds).toEqual([DEPENDENT]);
    expect(captureAutomatedUnblock).toHaveBeenCalledWith({
      tx,
      organizationId: ORG,
      changes: [
        {
          artifactId: DEPENDENT,
          before: IssueStatus.Blocked,
          after: IssueStatus.Todo,
        },
      ],
    });
  });
});

import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it, vi } from "vitest";
import {
  decodePrLinkRows,
  prLinkUpserts,
} from "@/__tests__/support/agent-sessions/pr-link-writes.test-helpers";
import { persistSessionPrArtifactLinks } from "./pr-links";
import { sessionPullRequestDetailKey } from "./pull-request-details";

describe("session PR set convergence", () => {
  it("downgrades branch-owned canonical rows on present-empty replay", async () => {
    const update = vi.fn().mockResolvedValue({ id: "link-1" });
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const executeRaw = vi.fn().mockResolvedValue(1);
    const tx = {
      $executeRaw: executeRaw,
      $queryRaw: vi.fn().mockResolvedValue([]),
      branchMaterializationRetry: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      artifactLink: {
        updateMany,
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockResolvedValue([
          {
            id: "link-1",
            metadata: { ...canonicalMetadata(), branchLinked: true },
          },
        ]),
        update,
      },
    } as unknown as Parameters<typeof persistSessionPrArtifactLinks>[0];

    await persistSessionPrArtifactLinks(
      tx,
      "org-1",
      "session-1",
      [],
      new Map()
    );

    expect(downgradeWrites(executeRaw)).toEqual([
      {
        id: "link-1",
        metadata: {
          branchLinked: true,
          linkKind: SessionArtifactLinkKind.SessionBranch,
          linkKinds: [SessionArtifactLinkKind.SessionBranch],
        },
      },
    ]);
    expect(update).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("downgrades links on DIFFERENT branches in ONE statement, each keeping its own metadata", async () => {
    const update = vi.fn().mockResolvedValue({ id: "link-1" });
    const updateMany = vi.fn().mockResolvedValue({ count: 3 });
    const executeRaw = vi.fn().mockResolvedValue(1);
    const branchNames = ["feat/one", "feat/two", "feat/three"];
    const tx = {
      $executeRaw: executeRaw,
      $queryRaw: vi.fn().mockResolvedValue([]),
      branchMaterializationRetry: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      artifactLink: {
        updateMany,
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockResolvedValue(
          branchNames.map((branchName, index) => ({
            id: `link-${index + 1}`,
            metadata: {
              ...canonicalMetadata(),
              branchLinked: true,
              branchName,
            },
          }))
        ),
        update,
      },
    } as unknown as Parameters<typeof persistSessionPrArtifactLinks>[0];

    await persistSessionPrArtifactLinks(
      tx,
      "org-1",
      "session-1",
      [],
      new Map()
    );

    expect(downgradeStatementCount(executeRaw)).toBe(1);
    expect(downgradeWrites(executeRaw)).toEqual(
      branchNames.map((branchName, index) => ({
        id: `link-${index + 1}`,
        metadata: {
          branchLinked: true,
          branchName,
          linkKind: SessionArtifactLinkKind.SessionBranch,
          linkKinds: [SessionArtifactLinkKind.SessionBranch],
        },
      }))
    );
    expect(update).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("preserves a temporarily unresolved member and converges deterministically", async () => {
    const existingMetadata = canonicalMetadata();
    let currentMetadata: Record<string, unknown> = existingMetadata;
    const executeRaw = vi.fn().mockImplementation((...call: unknown[]) => {
      const [written] = decodePrLinkRows(call);
      if (written) {
        currentMetadata = written.metadata;
      }
      return Promise.resolve(1);
    });
    const tx = {
      $executeRaw: executeRaw,
      $queryRaw: vi.fn().mockResolvedValue([]),
      branchMaterializationRetry: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      artifactLink: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockImplementation((args) => {
          if (args.where?.metadata?.path?.[0] === "branchLinked") {
            return Promise.resolve([]);
          }
          return Promise.resolve([
            { targetId: "branch-1", metadata: currentMetadata },
          ]);
        }),
        update: vi.fn().mockResolvedValue({ id: "link-1" }),
      },
      sessionDetail: {
        findUnique: vi.fn().mockResolvedValue({ metadata: null }),
        update: vi.fn().mockResolvedValue({ artifactId: "session-1" }),
      },
    } as unknown as Parameters<typeof persistSessionPrArtifactLinks>[0];
    const refs = [1, 2].map((prNumber) => ({
      repositoryFullName: "acme/web",
      prNumber,
      relationType: SessionPrRelationType.Created,
    }));

    await persistSessionPrArtifactLinks(
      tx,
      "org-1",
      "session-1",
      refs,
      detailMap([2])
    );
    const firstRefs = prLinkUpserts(executeRaw)[0].create.metadata.prRefs as {
      prNumber: number;
    }[];
    expect(firstRefs.map((ref: { prNumber: number }) => ref.prNumber)).toEqual([
      1, 2,
    ]);

    await persistSessionPrArtifactLinks(
      tx,
      "org-1",
      "session-1",
      refs,
      detailMap([1, 2])
    );
    expect(prLinkUpserts(executeRaw)[1].create.metadata.prRefs).toEqual(
      firstRefs
    );
  });

  it("re-derives the branch kind when a snapshot retracts to prose-only (ISS-5823)", async () => {
    const executeRaw = vi.fn().mockResolvedValue(1);
    const tx = {
      $executeRaw: executeRaw,
      $queryRaw: vi.fn().mockResolvedValue([]),
      branchMaterializationRetry: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      artifactLink: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockImplementation((args) => {
          if (args.where?.metadata?.path?.[0] === "branchLinked") {
            return Promise.resolve([]);
          }
          return Promise.resolve([
            { targetId: "branch-1", metadata: canonicalMetadata() },
          ]);
        }),
        update: vi.fn().mockResolvedValue({ id: "link-1" }),
      },
      sessionDetail: {
        findUnique: vi.fn().mockResolvedValue({ metadata: null }),
        update: vi.fn().mockResolvedValue({ artifactId: "session-1" }),
      },
    } as unknown as Parameters<typeof persistSessionPrArtifactLinks>[0];

    await persistSessionPrArtifactLinks(
      tx,
      "org-1",
      "session-1",
      [
        {
          repositoryFullName: "acme/web",
          prNumber: 1,
          relationType: SessionPrRelationType.Referenced,
          method: ArtifactRefMethod.PrMentionInProse,
        },
      ],
      detailMap([1])
    );

    const written = prLinkUpserts(executeRaw)[0].create.metadata;
    expect(written.linkKinds).not.toContain(
      SessionArtifactLinkKind.SessionBranch
    );
    expect(written.linkKind).toBe(SessionArtifactLinkKind.SessionPrProse);
  });

  it("dedupes unresolved refs on the canonical PR identity (ISS-7060)", async () => {
    const update = vi.fn().mockResolvedValue({ artifactId: "session-1" });
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      $queryRaw: vi.fn().mockResolvedValue([]),
      branchMaterializationRetry: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      artifactLink: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue({ id: "link-1" }),
      },
      sessionDetail: {
        findUnique: vi.fn().mockResolvedValue({
          metadata: {
            _unresolvedPrRefs: [
              { repositoryFullName: "Acme/Web", prNumber: 7 },
            ],
          },
        }),
        update,
      },
    } as unknown as Parameters<typeof persistSessionPrArtifactLinks>[0];

    await persistSessionPrArtifactLinks(
      tx,
      "org-1",
      "session-1",
      [
        {
          repositoryFullName: "acme/web",
          prNumber: 7,
          relationType: SessionPrRelationType.Created,
        },
        {
          repositoryFullName: "acme/web.git",
          prNumber: 7,
          relationType: SessionPrRelationType.Created,
        },
        {
          repositoryFullName: "acme/other",
          prNumber: 9,
          relationType: SessionPrRelationType.Created,
        },
      ],
      new Map()
    );

    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0].data.metadata._unresolvedPrRefs).toEqual([
      { repositoryFullName: "Acme/Web", prNumber: 7 },
      { repositoryFullName: "acme/other", prNumber: 9 },
    ]);
  });
});

function downgradeCalls(
  executeRaw: ReturnType<typeof vi.fn>
): [unknown, string[], string[], string][] {
  return executeRaw.mock.calls.filter((call) =>
    (call[0] as string[]).join("").includes("UPDATE artifact_links")
  ) as [unknown, string[], string[], string][];
}

function downgradeStatementCount(executeRaw: ReturnType<typeof vi.fn>): number {
  return downgradeCalls(executeRaw).length;
}

function downgradeWrites(
  executeRaw: ReturnType<typeof vi.fn>
): { id: string; metadata: unknown }[] {
  const calls = downgradeCalls(executeRaw);
  return calls.flatMap(([, ids, metadata]) =>
    ids.map((id, index) => ({ id, metadata: JSON.parse(metadata[index]) }))
  );
}

function canonicalMetadata() {
  return {
    linkKind: SessionArtifactLinkKind.SessionBranch,
    linkKinds: [
      SessionArtifactLinkKind.SessionBranch,
      SessionArtifactLinkKind.SessionPrSet,
    ],
    prRefs: [1, 2].map((prNumber) => ({
      repositoryFullName: "acme/web",
      prNumber,
      relationTypes: [SessionPrRelationType.Created],
    })),
  };
}

function detailMap(numbers: number[]) {
  return new Map(
    numbers.map((number) => [
      sessionPullRequestDetailKey("acme/web", number),
      { prDetailId: `pr-${number}`, branchArtifactId: "branch-1" },
    ])
  );
}

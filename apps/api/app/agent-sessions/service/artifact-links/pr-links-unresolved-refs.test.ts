import { SessionPrRelationType } from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it, vi } from "vitest";
import { persistSessionPrArtifactLinks } from "./pr-links";

const ORG = "org-1";
const SESSION_ARTIFACT_ID = "session-1";
const REPO = "acme/web";
const UNRESOLVED_PR_NUMBER = 9;
const UNRELATED_PR_NUMBER = 999;

describe("persistSessionPrArtifactLinks — unresolved PR ref reconciliation", () => {
  it("preserves only a matched unresolved ref's link and keeps a valid pre-existing cause while dropping a malformed one", async () => {
    const { run, deletedLinkIds, sessionUpdate, retractionWhere } = lane({
      storedPrNumber: UNRELATED_PR_NUMBER,
    });

    await run();

    expect(deletedLinkIds()).toEqual(["link-old", "link-keep"]);
    expect(retractionWhere()).toMatchObject({
      organizationId: ORG,
      sourceId: SESSION_ARTIFACT_ID,
    });

    const metadataUpdate = sessionUpdate.mock.calls.find(
      (call) =>
        (call[0] as { data: { metadata?: unknown } }).data.metadata !==
        undefined
    );
    expect(metadataUpdate).toBeDefined();
    const stored = (
      metadataUpdate![0] as {
        data: { metadata: { _unresolvedPrRefs: unknown } };
      }
    ).data.metadata._unresolvedPrRefs;
    expect(stored).toEqual([
      {
        repositoryFullName: "legacy/repo",
        prNumber: 5,
        cause: "provider_lookup_failed",
      },
      { repositoryFullName: REPO, prNumber: UNRESOLVED_PR_NUMBER },
    ]);
  });

  it("spares the link whose stored refs match the unresolved ref, and retracts the rest", async () => {
    const { run, deletedLinkIds } = lane({
      storedPrNumber: UNRESOLVED_PR_NUMBER,
    });

    await run();

    expect(deletedLinkIds()).toEqual(["link-old"]);
  });
});

function lane(input: { storedPrNumber: number }) {
  const sessionUpdate = vi
    .fn()
    .mockResolvedValue({ artifactId: SESSION_ARTIFACT_ID });
  const executeRaw = vi.fn().mockResolvedValue(1);
  const retractionLookup = vi.fn();
  const artifactLinkFindMany = vi.fn().mockImplementation((args) => {
    if (args.where?.metadata?.path) {
      return Promise.resolve([]);
    }
    if (args.select?.metadata !== undefined) {
      return Promise.resolve([
        {
          targetId: "branch-keep",
          metadata: {
            prRefs: [
              {
                repositoryFullName: REPO,
                prNumber: input.storedPrNumber,
                relationTypes: [SessionPrRelationType.Created],
              },
            ],
          },
        },
      ]);
    }
    retractionLookup(args);
    return Promise.resolve([
      { id: "link-old", targetId: "branch-old" },
      { id: "link-keep", targetId: "branch-keep" },
    ]);
  });
  const tx = {
    $executeRaw: executeRaw,
    $queryRaw: vi.fn().mockResolvedValue([]),
    artifactLink: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: artifactLinkFindMany,
      update: vi.fn().mockResolvedValue({ id: "link-1" }),
      upsert: vi.fn().mockResolvedValue({ id: "link-1" }),
    },
    sessionDetail: {
      findUnique: vi.fn().mockResolvedValue({
        metadata: {
          _unresolvedPrRefs: [
            {
              repositoryFullName: "legacy/repo",
              prNumber: 5,
              cause: "provider_lookup_failed",
            },
            { repositoryFullName: "legacy/repo2", prNumber: 6, cause: 42 },
          ],
        },
      }),
      update: sessionUpdate,
    },
  } as unknown as Parameters<typeof persistSessionPrArtifactLinks>[0];

  return {
    sessionUpdate,
    run: () =>
      persistSessionPrArtifactLinks(
        tx,
        ORG,
        SESSION_ARTIFACT_ID,
        [
          {
            repositoryFullName: REPO,
            prNumber: UNRESOLVED_PR_NUMBER,
            relationType: SessionPrRelationType.Created,
          },
        ],
        new Map()
      ),
    retractionWhere: () => retractionLookup.mock.calls[0]?.[0].where,
    deletedLinkIds: () => {
      const call = executeRaw.mock.calls.find(
        ([strings]) =>
          Array.isArray(strings) &&
          strings.join("").includes("DELETE FROM artifact_links")
      );
      return call?.[2];
    },
  };
}

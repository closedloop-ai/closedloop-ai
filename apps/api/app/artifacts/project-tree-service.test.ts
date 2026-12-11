import { beforeEach, describe, expect, it, vi } from "vitest";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";

vi.mock("@/app/artifacts/project-tree-service/enrichment-reads", () => ({
  readBranchCanonicalStatusesBestEffort: vi.fn(async () => new Map()),
  readCommentCountsBestEffort: vi.fn(async () => new Map()),
}));

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule();
});

vi.mock("@/app/branches/branch-product-eligibility-service", () => ({
  branchProductEligibilityService: { findByIds: vi.fn() },
}));

vi.mock("@/app/branches/branch-provider-fallback-service", () => ({
  branchProviderFallbackService: { findByIds: vi.fn() },
}));

vi.mock("@/app/tags/tag-projection-select", () => ({
  mapTagRelations: vi.fn(() => []),
}));

vi.mock("@/app/custom-fields/values-service", () => ({
  customFieldValuesService: { getValuesForEntity: vi.fn(async () => []) },
}));

vi.mock("@/app/documents/project-artifact-placement-state", () => ({
  readProjectPlacementVersion: vi.fn(async () => "placement-version"),
}));

vi.mock("@/lib/db-utils", () => ({
  basicUserSelect: { select: { id: true, name: true } },
}));

import { BranchProductEligibility } from "@repo/api/src/types/branch-product-eligibility";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ProjectArtifactBoardSortDirection } from "@repo/api/src/types/project-artifact-board-page";
import { ProjectTreeCategory } from "@repo/api/src/types/project-tree";
import { ProjectTreeRootSort } from "@repo/api/src/types/project-tree-root-order";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { makeSequencedProducesLinkFactory } from "@/__tests__/support/artifacts/project-tree.test-fixtures";
import {
  readBranchCanonicalStatusesBestEffort,
  readCommentCountsBestEffort,
} from "@/app/artifacts/project-tree-service/enrichment-reads";
import { branchProductEligibilityService } from "@/app/branches/branch-product-eligibility-service";
import { branchProviderFallbackService } from "@/app/branches/branch-provider-fallback-service";
import { basicUserSelect } from "@/lib/db-utils";
import { mockWithDbAll } from "../../__tests__/utils/db-helpers";
import { projectTreeService } from "./project-tree-service";
import { decodeProjectHierarchyCursor } from "./project-tree-service/hierarchy-projection";

const projectId = "11111111-1111-7111-8111-111111111111";
const organizationId = "33333333-3333-7333-8333-333333333333";
const contributorUserId = "22222222-2222-7222-8222-222222222222";
const documentId = "44444444-4444-7444-8444-444444444444";
const branchId = "55555555-5555-7555-8555-555555555555";
const externalProjectId = "66666666-6666-7666-8666-666666666666";

describe("projectTreeService", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockDb = createMockDb();
    mockWithDbAll(mockDb);
    vi.mocked(branchProductEligibilityService.findByIds).mockResolvedValue(
      new Map()
    );
    vi.mocked(branchProviderFallbackService.findByIds).mockResolvedValue(
      new Set()
    );
  });

  it("projects API-owned provider fallback availability onto Branch rows", async () => {
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(branchId, ArtifactType.BRANCH, 1000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    vi.mocked(branchProviderFallbackService.findByIds).mockResolvedValue(
      new Set([branchId])
    );

    const result = await projectTreeService.getManuallyOrderedProjectTree(
      projectId,
      organizationId
    );

    expect(result.nodes[0]?.root.hasCompatibilityProviderFallback).toBe(true);
  });

  it("advertises status mutation capability on document tree rows only", async () => {
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      makeArtifact(branchId, ArtifactType.BRANCH, 2000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const result = await projectTreeService.getManuallyOrderedProjectTree(
      projectId,
      organizationId
    );

    expect(result.nodes[0]?.root.statusMutation).toEqual({
      allowedStatuses: [
        DocumentStatus.Draft,
        DocumentStatus.InReview,
        DocumentStatus.ChangesRequested,
        DocumentStatus.Approved,
        DocumentStatus.Executed,
        DocumentStatus.Obsolete,
      ],
      expectedStatusField: "expectedStatus",
      expectedStatusByIdField: "expectedStatusById",
    });
    expect(result.nodes[1]?.root.statusMutation).toBeUndefined();
  });

  it("projects API-owned eligibility onto Branch rows", async () => {
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(branchId, ArtifactType.BRANCH, 1000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    vi.mocked(branchProductEligibilityService.findByIds).mockResolvedValue(
      new Map([[branchId, BranchProductEligibility.Eligible]])
    );

    const result = await projectTreeService.getManuallyOrderedProjectTree(
      projectId,
      organizationId
    );

    expect(result.nodes[0]?.root.productEligibility).toBe(
      BranchProductEligibility.Eligible
    );
    expect(branchProductEligibilityService.findByIds).toHaveBeenCalledWith(
      organizationId,
      [branchId]
    );
  });

  it("reads the full project tree when no contributor filter is present", async () => {
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      makeArtifact(branchId, ArtifactType.BRANCH, 2000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const result = await projectTreeService.getManuallyOrderedProjectTree(
      projectId,
      organizationId
    );

    expect(withDb).toHaveBeenCalledTimes(2);
    expect(mockDb.$queryRaw).not.toHaveBeenCalled();
    expect(mockDb.artifact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          projectId,
          organizationId,
          AND: [sourceVisibleArtifactWhere(organizationId)],
        },
      })
    );
    expect(result.nodes.map((node) => node.root.id)).toEqual([
      documentId,
      branchId,
    ]);
  });

  it("AC-007 orders each child neighborhood by the canonical rank comparator", async () => {
    const childA = "77777777-7777-7777-8777-777777777771";
    const childB = "77777777-7777-7777-8777-777777777772";
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 0),
      makeArtifact(childA, ArtifactType.DOCUMENT, 2000),
      makeArtifact(childB, ArtifactType.DOCUMENT, 1000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      { ...makeArtifactLink(documentId, childA), sortOrder: 2000 },
      { ...makeArtifactLink(documentId, childB), sortOrder: 1000 },
    ]);

    const result = await projectTreeService.getManuallyOrderedProjectTree(
      projectId,
      organizationId,
      {}
    );

    expect(result.nodes).toHaveLength(1);
    expect(result.nodes[0]?.children.map(({ id }) => id)).toEqual([
      childB,
      childA,
    ]);
  });

  it("orders unplaced children oldest first after ranked children with a stable tie", async () => {
    const ranked = "77777777-7777-7777-8777-777777777770";
    const older = "77777777-7777-7777-8777-777777777771";
    const tiedHigh = "77777777-7777-7777-8777-777777777773";
    const tiedLow = "77777777-7777-7777-8777-777777777772";
    const newer = "77777777-7777-7777-8777-777777777774";
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 0),
      makeArtifact(newer, ArtifactType.DOCUMENT, 0, {
        createdAt: new Date("2026-07-05T00:00:00.000Z"),
      }),
      makeArtifact(tiedHigh, ArtifactType.DOCUMENT, 0, {
        createdAt: new Date("2026-07-03T00:00:00.000Z"),
      }),
      makeArtifact(ranked, ArtifactType.DOCUMENT, 0, {
        createdAt: new Date("2026-07-06T00:00:00.000Z"),
      }),
      makeArtifact(older, ArtifactType.DOCUMENT, 0, {
        createdAt: new Date("2026-07-01T00:00:00.000Z"),
      }),
      makeArtifact(tiedLow, ArtifactType.DOCUMENT, 0, {
        createdAt: new Date("2026-07-03T00:00:00.000Z"),
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      { ...makeArtifactLink(documentId, newer), sortOrder: null },
      { ...makeArtifactLink(documentId, tiedHigh), sortOrder: null },
      { ...makeArtifactLink(documentId, ranked), sortOrder: 1000 },
      { ...makeArtifactLink(documentId, older), sortOrder: null },
      { ...makeArtifactLink(documentId, tiedLow), sortOrder: null },
    ]);

    const result = await projectTreeService.getManuallyOrderedProjectTree(
      projectId,
      organizationId,
      {}
    );

    expect(result.nodes[0]?.children.map(({ id }) => id)).toEqual([
      ranked,
      older,
      tiedLow,
      tiedHigh,
      newer,
    ]);
  });

  it("keeps non-branch artifacts while filtering branch roots by contributor writes", async () => {
    mockDb.$queryRaw.mockResolvedValue([{ id: branchId }]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      makeArtifact(branchId, ArtifactType.BRANCH, 2000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const result = await projectTreeService.getManuallyOrderedProjectTree(
      projectId,
      organizationId,
      { contributorUserId }
    );

    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mockDb.artifact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { type: { not: ArtifactType.BRANCH } },
            { id: { in: [branchId] } },
          ],
          projectId,
          organizationId,
          AND: [sourceVisibleArtifactWhere(organizationId)],
        },
      })
    );
    expect(result.nodes.map((node) => node.root.id)).toEqual([
      documentId,
      branchId,
    ]);
  });

  it("promotes a category match after the unfiltered bound and preserves its parent context", async () => {
    mockDb.$queryRaw
      .mockResolvedValueOnce([
        { hierarchySeed: "hierarchy", mutationSeed: "mutation" },
      ])
      .mockResolvedValueOnce([
        hierarchyRow(documentId, branchId, "2026-10-20T02:00:00.000Z"),
      ])
      .mockResolvedValueOnce([])

      .mockResolvedValueOnce([
        { all: 2, prds: 1, features: 0, plans: 0, branches: 1 },
      ]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 1000, {
        subtype: ArtifactSubtype.PRD,
      }),
      makeArtifact(branchId, ArtifactType.BRANCH, 0),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeArtifactLink(branchId, documentId),
    ]);

    const result = await projectTreeService.getProjectTree(
      projectId,
      organizationId,
      { category: ProjectTreeCategory.Prds, hierarchy: true, limit: 1 }
    );

    expect(mockDb.artifactLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          targetId: { in: [documentId] },
          sourceId: { notIn: expect.arrayContaining([documentId, branchId]) },
        }),
      })
    );
    expect(result.nodes).toHaveLength(1);
    expect(result.nodes[0]?.root.id).toBe(documentId);
    expect(result.nodes[0]?.children).toEqual([]);
    expect(result.nodes[0]?.hierarchy).toMatchObject({
      childCount: 0,
      hierarchyPath: [documentId],
    });
    expect(result.flatParents).toEqual([
      expect.objectContaining({
        childId: documentId,
        parent: expect.objectContaining({ id: branchId }),
      }),
    ]);
    expect(result.artifactTotals).toEqual({
      all: 2,
      [ProjectTreeCategory.Prds]: 1,
      [ProjectTreeCategory.Features]: 0,
      [ProjectTreeCategory.Plans]: 0,
      [ProjectTreeCategory.Branches]: 1,
    });
  });

  it("carries the first read's population counts on the details response (ISS-14609)", async () => {
    const totalsRow = { all: 3, prds: 1, features: 1, plans: 0, branches: 1 };
    mockDb.$queryRaw.mockImplementation((query: { strings?: string[] }) => {
      const text = (query.strings ?? []).join("");
      if (text.includes("hierarchy_version")) {
        return Promise.resolve([
          { hierarchySeed: "hierarchy", mutationSeed: "mutation" },
        ]);
      }
      if (text.includes("COUNT(*) FILTER")) {
        return Promise.resolve([totalsRow]);
      }
      if (text.includes("a.project_id")) {
        return Promise.resolve([
          hierarchyRow(documentId, null, "2026-10-20T02:00:00.000Z"),
        ]);
      }
      return Promise.resolve([]);
    });
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 1000, {
        subtype: ArtifactSubtype.PRD,
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    mockDb.tagArtifact.findMany.mockResolvedValue([]);
    mockDb.documentDetail.findMany.mockResolvedValue([]);

    const result = await projectTreeService.getProjectTreeWithDetails(
      projectId,
      organizationId,
      { hierarchy: true, limit: 1 }
    );

    expect(result.artifactTotals).toEqual({
      all: 3,
      [ProjectTreeCategory.Prds]: 1,
      [ProjectTreeCategory.Features]: 1,
      [ProjectTreeCategory.Plans]: 0,
      [ProjectTreeCategory.Branches]: 1,
    });
  });

  it("restarts optional Comments ordering in a fresh snapshot and continues its stored order", async () => {
    const versions = [
      { hierarchyVersion: "version", mutationVersion: "place" },
    ];
    const row = (id: string, rank: number) => ({
      ...hierarchyRow(id, null, "2026-10-20T02:00:00.000Z"),
      sortOrder: rank,
      k0: null,
      k1: rank,
      k2: new Date("2026-10-20T02:00:00.000Z"),
      k3: id,
    });
    const leading = row(documentId, 1);
    const trailing = row(branchId, 2);
    mockDb.$queryRaw
      .mockResolvedValueOnce(versions)
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("optional count is unavailable"))
      .mockResolvedValueOnce(versions)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([leading, trailing])
      .mockResolvedValueOnce([])
      // ISS-14609: the first read also counts the project's artifact totals.
      .mockResolvedValueOnce([]);
    mockDb.artifact.findMany
      .mockResolvedValueOnce([makeArtifact(documentId, ArtifactType.BRANCH, 1)])
      .mockResolvedValueOnce([makeArtifact(branchId, ArtifactType.BRANCH, 2)]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    const options = {
      category: ProjectTreeCategory.Branches,
      hierarchy: true,
      limit: 1,
      rootOrder: {
        by: ProjectTreeRootSort.Comments,
        direction: ProjectArtifactBoardSortDirection.Desc,
      },
    };
    const first = await projectTreeService.getProjectTree(
      projectId,
      organizationId,
      options
    );
    expect(withDb.tx).toHaveBeenCalledTimes(2);
    expect(first.nodes.map((node) => node.root.id)).toEqual([documentId]);
    const rootCursor = first.hierarchy?.rootNextCursor;
    expect(
      decodeProjectHierarchyCursor(rootCursor ?? "").orderedScope
    ).toMatchObject({
      storedOrder: true,
    });
    mockDb.$queryRaw
      .mockResolvedValueOnce(versions)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([leading])
      .mockResolvedValueOnce([trailing])
      .mockResolvedValueOnce([]);

    const next = await projectTreeService.getProjectTree(
      projectId,
      organizationId,
      { ...options, rootCursor }
    );
    expect(next.nodes.map((node) => node.root.id)).toEqual([branchId]);
    expect(withDb.tx).toHaveBeenCalledTimes(3);
  });

  it("carries each counted artifact's comment count on the detailed tree and none for a session (AC-5)", async () => {
    const sessionId = "77777777-7777-7777-8777-777777777777";
    vi.mocked(readCommentCountsBestEffort).mockResolvedValueOnce(
      new Map([
        [documentId, 2],
        [branchId, 3],
      ])
    );
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      makeArtifact(branchId, ArtifactType.BRANCH, 2000),
      makeArtifact(sessionId, ArtifactType.SESSION, 3000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    mockDb.tagArtifact.findMany.mockResolvedValue([]);
    mockDb.documentDetail.findMany.mockResolvedValue([]);

    const result =
      await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
        projectId,
        organizationId
      );
    const rootOf = (id: string) =>
      result.nodes.find((node) => node.root.id === id)?.root;

    expect(rootOf(documentId)?.commentCount).toBe(2);
    expect(rootOf(branchId)?.commentCount).toBe(3);
    expect(rootOf(sessionId)).not.toHaveProperty("commentCount");

    expect(readCommentCountsBestEffort).toHaveBeenCalledWith(
      organizationId,
      expect.not.arrayContaining([sessionId])
    );
  });

  it("serializes a successful empty tag read as [] while unenriched trees omit tags (ISS-14100)", async () => {
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      makeArtifact(branchId, ArtifactType.BRANCH, 2000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    mockDb.tagArtifact.findMany.mockResolvedValue([]);
    mockDb.documentDetail.findMany.mockResolvedValue([]);

    const plain = await projectTreeService.getManuallyOrderedProjectTree(
      projectId,
      organizationId
    );
    for (const node of plain.nodes) {
      expect(node.root).not.toHaveProperty("tags");
    }
    const detailed =
      await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
        projectId,
        organizationId
      );
    expect(detailed.nodes).toHaveLength(2);
    const serialized = JSON.parse(JSON.stringify(detailed));
    for (const node of serialized.nodes) {
      expect(node.root.tags).toEqual([]);
    }
  });

  it("carries the canonical Branch status on a Branch row only (AC-3)", async () => {
    vi.mocked(readBranchCanonicalStatusesBestEffort).mockResolvedValueOnce(
      new Map([[branchId, "draft"]])
    );
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      makeArtifact(branchId, ArtifactType.BRANCH, 2000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    mockDb.tagArtifact.findMany.mockResolvedValue([]);
    mockDb.documentDetail.findMany.mockResolvedValue([]);

    const result =
      await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
        projectId,
        organizationId
      );
    const rootOf = (id: string) =>
      result.nodes.find((node) => node.root.id === id)?.root;

    expect(rootOf(branchId)?.branchStatus).toBe("draft");
    expect(rootOf(documentId)).not.toHaveProperty("branchStatus");
    expect(readBranchCanonicalStatusesBestEffort).toHaveBeenCalledWith(
      organizationId,
      [branchId]
    );
  });

  it("leaves comment counts and Branch status to addBestEffortViewDetails when deferred (ISS-13742)", async () => {
    vi.mocked(readCommentCountsBestEffort).mockResolvedValueOnce(
      new Map([[documentId, 2]])
    );
    vi.mocked(readBranchCanonicalStatusesBestEffort).mockResolvedValueOnce(
      new Map([[branchId, "draft"]])
    );
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      makeArtifact(branchId, ArtifactType.BRANCH, 2000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeArtifactLink(documentId, branchId),
    ]);
    mockDb.tagArtifact.findMany.mockResolvedValue([]);
    mockDb.documentDetail.findMany.mockResolvedValue([]);

    const deferred =
      await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
        projectId,
        organizationId,
        {},
        { deferBestEffort: true }
      );
    const documentOf = (tree: typeof deferred): Record<string, unknown> =>
      tree.nodes[0]?.root ?? {};
    const branchOf = (tree: typeof deferred): Record<string, unknown> =>
      tree.nodes[0]?.children[0] ?? {};

    expect(deferred.nodes[0]?.children.map(({ id }) => id)).toEqual([branchId]);
    expect(readCommentCountsBestEffort).not.toHaveBeenCalled();
    expect(readBranchCanonicalStatusesBestEffort).not.toHaveBeenCalled();
    expect(documentOf(deferred)).not.toHaveProperty("commentCount");
    expect(branchOf(deferred)).not.toHaveProperty("branchStatus");

    const completed = await projectTreeService.addBestEffortViewDetails(
      deferred,
      organizationId
    );

    expect(documentOf(completed).commentCount).toBe(2);
    expect(branchOf(completed).branchStatus).toBe("draft");
    expect(readCommentCountsBestEffort).toHaveBeenCalledWith(
      organizationId,
      expect.arrayContaining([documentId, branchId])
    );
  });

  it("leaves comment counts and Branch status out of a deferred manually ordered read (ISS-13742)", async () => {
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      makeArtifact(branchId, ArtifactType.BRANCH, 2000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    mockDb.tagArtifact.findMany.mockResolvedValue([]);
    mockDb.documentDetail.findMany.mockResolvedValue([]);

    await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
      projectId,
      organizationId,
      {},
      { deferBestEffort: true }
    );

    expect(readCommentCountsBestEffort).not.toHaveBeenCalled();
    expect(readBranchCanonicalStatusesBestEffort).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "the comment-count read failed",
      counts: new Map<string, number>(),
      statuses: new Map([[branchId, "draft"]]),
      expectedCount: undefined,
      expectedStatus: "draft",
    },
    {
      name: "the branch-status read failed",
      counts: new Map([[branchId, 3]]),
      statuses: new Map<string, string>(),
      expectedCount: 3,
      expectedStatus: undefined,
    },
  ])(
    "[ISS-13167] still carries the other optional field and the whole tree when $name",
    async ({ counts, statuses, expectedCount, expectedStatus }) => {
      vi.mocked(readCommentCountsBestEffort).mockResolvedValueOnce(counts);
      vi.mocked(readBranchCanonicalStatusesBestEffort).mockResolvedValueOnce(
        statuses as Map<string, never>
      );
      mockDb.artifact.findMany.mockResolvedValue([
        makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
        makeArtifact(branchId, ArtifactType.BRANCH, 2000),
      ]);
      mockDb.artifactLink.findMany.mockResolvedValue([]);
      mockDb.tagArtifact.findMany.mockResolvedValue([]);
      mockDb.documentDetail.findMany.mockResolvedValue([
        { artifactId: documentId, latestVersion: 4 },
      ]);

      const result =
        await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
          projectId,
          organizationId
        );
      const rootOf = (id: string) =>
        result.nodes.find((node) => node.root.id === id)?.root;

      expect(result.nodes).toHaveLength(2);
      expect(rootOf(documentId)?.currentVersion).toBe(4);
      expect(rootOf(branchId)?.commentCount).toBe(expectedCount);
      expect(rootOf(branchId)?.branchStatus).toBe(expectedStatus);
    }
  );

  it("still returns the tree, without the optional fields, when the optional reads yield nothing (AC-5)", async () => {
    vi.mocked(readCommentCountsBestEffort).mockResolvedValueOnce(new Map());
    vi.mocked(readBranchCanonicalStatusesBestEffort).mockResolvedValueOnce(
      new Map()
    );
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      makeArtifact(branchId, ArtifactType.BRANCH, 2000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    mockDb.tagArtifact.findMany.mockResolvedValue([]);
    mockDb.documentDetail.findMany.mockResolvedValue([
      { artifactId: documentId, latestVersion: 4 },
    ]);

    const result =
      await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
        projectId,
        organizationId
      );
    const document = result.nodes.find(
      (node) => node.root.id === documentId
    )?.root;

    expect(result.nodes).toHaveLength(2);
    expect(document?.currentVersion).toBe(4);
    expect(document).not.toHaveProperty("commentCount");
  });

  it("selects the project artifact scope exactly once for a detailed read", async () => {
    const contributorScopedWhere = {
      OR: [{ type: { not: ArtifactType.BRANCH } }, { id: { in: [branchId] } }],
      projectId,
      organizationId,
    };
    mockDb.$queryRaw.mockResolvedValue([{ id: branchId }]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      makeArtifact(branchId, ArtifactType.BRANCH, 2000),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    mockDb.tagArtifact.findMany.mockResolvedValue([]);
    mockDb.documentDetail.findMany.mockResolvedValue([
      { artifactId: documentId, latestVersion: 7 },
    ]);

    const result =
      await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
        projectId,
        organizationId,
        { contributorUserId }
      );

    expect(
      result.nodes.find((node) => node.root.id === documentId)?.root
        .currentVersion
    ).toBe(7);
    expect(
      result.nodes.find((node) => node.root.id === documentId)?.root
        .customFieldValues
    ).toEqual([]);
    expect(
      result.nodes.find((node) => node.root.id === branchId)?.root
    ).not.toHaveProperty("currentVersion");
    expect(
      result.nodes.find((node) => node.root.id === branchId)?.root
    ).not.toHaveProperty("customFieldValues");
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mockDb.artifact.findMany).toHaveBeenCalledTimes(1);
    expect(mockDb.artifact.findMany).toHaveBeenCalledWith({
      where: {
        ...contributorScopedWhere,
        AND: [sourceVisibleArtifactWhere(organizationId)],
      },
      include: { assignee: basicUserSelect },
    });
    expect(mockDb.tagArtifact.findMany).toHaveBeenCalledWith({
      where: { artifactId: { in: [documentId, branchId] } },
      include: { tag: true },
    });
    expect(result.nodes.map((node) => node.root.id)).toEqual([
      documentId,
      branchId,
    ]);
  });

  it("does not expose same-project filtered branches as external parents", async () => {
    mockDb.$queryRaw.mockResolvedValue([]);
    mockDb.artifact.findMany
      .mockResolvedValueOnce([
        makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      ])
      .mockResolvedValueOnce([
        makeArtifact(branchId, ArtifactType.BRANCH, 500),
      ]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeArtifactLink(branchId, documentId),
    ]);

    const result = await projectTreeService.getManuallyOrderedProjectTree(
      projectId,
      organizationId,
      { contributorUserId }
    );

    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(1);
    expect(result.nodes.map((node) => node.root.id)).toEqual([documentId]);
    expect(result.externalParents).toEqual([]);
  });

  it("requires contributor visibility for external branch parents", async () => {
    const externalBranch = makeArtifact(branchId, ArtifactType.BRANCH, 500, {
      projectId: externalProjectId,
    });
    mockDb.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    mockDb.artifact.findMany
      .mockResolvedValueOnce([
        makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      ])
      .mockResolvedValueOnce([externalBranch]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeArtifactLink(branchId, documentId),
    ]);

    const result = await projectTreeService.getManuallyOrderedProjectTree(
      projectId,
      organizationId,
      { contributorUserId }
    );

    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2);
    expect(result.externalParents).toEqual([]);
  });

  it("projects eligibility and provider fallback onto cross-project Branch parents (ISS-13388)", async () => {
    mockDb.artifact.findMany
      .mockResolvedValueOnce([
        makeArtifact(documentId, ArtifactType.DOCUMENT, 1000),
      ])
      .mockResolvedValueOnce([
        makeArtifact(branchId, ArtifactType.BRANCH, 500, {
          projectId: externalProjectId,
        }),
      ]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeArtifactLink(branchId, documentId),
    ]);
    vi.mocked(branchProductEligibilityService.findByIds).mockImplementation(
      (_organizationId, ids) =>
        Promise.resolve(
          new Map(
            ids
              .filter((id) => id === branchId)
              .map((id) => [id, BranchProductEligibility.Eligible])
          )
        )
    );
    vi.mocked(branchProviderFallbackService.findByIds).mockImplementation(
      (_organizationId, ids) =>
        Promise.resolve(new Set(ids.filter((id) => id === branchId)))
    );

    const result = await projectTreeService.getManuallyOrderedProjectTree(
      projectId,
      organizationId
    );

    expect(result.externalParents).toHaveLength(1);
    expect(result.externalParents[0]?.parent.productEligibility).toBe(
      BranchProductEligibility.Eligible
    );
    expect(
      result.externalParents[0]?.parent.hasCompatibilityProviderFallback
    ).toBe(true);
  });
});

function createMockDb() {
  return {
    $queryRaw: vi.fn(),
    artifact: {
      findMany: vi.fn(),
    },
    artifactLink: {
      findMany: vi.fn(),
    },
    documentDetail: { findMany: vi.fn().mockResolvedValue([]) },
    tagArtifact: {
      findMany: vi.fn(),
    },
  };
}

function makeArtifact(
  id: string,
  type: ArtifactType,
  sortOrder: number,
  overrides: {
    createdAt?: Date;
    projectId?: string;
    subtype?: ArtifactSubtype;
  } = {}
) {
  return {
    id,
    organizationId,
    projectId: overrides.projectId ?? projectId,
    type,
    subtype: overrides.subtype ?? null,
    name: id,
    status: DocumentStatus.Draft,
    sortOrder,
    createdAt: overrides.createdAt ?? new Date("2026-07-03T00:00:00.000Z"),
    assignee: null,
  };
}

function hierarchyRow(
  id: string,
  parentId: string | null,
  createdAt: string,
  sortOrder = 10
) {
  return {
    createdAt: new Date(createdAt),
    id,
    parentId,
    projectId,
    sortOrder,
  };
}

const makeArtifactLink = makeSequencedProducesLinkFactory();

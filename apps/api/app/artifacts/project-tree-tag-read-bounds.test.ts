import { beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@/app/tags/service", () => ({
  mapTagRelations: vi.fn((relations: { tag: unknown }[]) =>
    relations.map((relation) => relation.tag)
  ),
}));

vi.mock("@/app/documents/project-artifact-placement-state", () => ({
  readProjectPlacementVersion: vi.fn(async () => undefined),
}));
vi.mock("@/lib/db-utils", () => ({
  basicUserSelect: { select: { id: true, name: true } },
}));

import { ArtifactType } from "@repo/database";
import { POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import { mockWithDbCall } from "../../__tests__/utils/db-helpers";
import { projectTreeService } from "./project-tree-service";
import { TAG_RELATION_ID_CHUNK_SIZE } from "./project-tree-service/tag-relations-read";

const projectId = "11111111-1111-7111-8111-111111111111";
const organizationId = "33333333-3333-7333-8333-333333333333";
const CREATED_AT = new Date("2026-08-05T12:00:00.000Z");

type TagReadArgs = { where: { artifactId: { in: string[] } } };

const ABOVE_CEILING_ID_COUNT = POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS + 1;

function createMockDb() {
  return {
    $queryRaw: vi.fn(),
    artifact: { findMany: vi.fn() },
    artifactLink: { findMany: vi.fn() },
    documentDetail: { findMany: vi.fn().mockResolvedValue([]) },
    tagArtifact: { findMany: vi.fn() },
  };
}

function artifactId(index: number): string {
  return `a${String(index).padStart(11, "0")}-1111-7111-8111-111111111111`;
}

function documents(count: number) {
  return Array.from({ length: count }, (_unused, index) => ({
    assignee: null,
    createdAt: CREATED_AT,
    id: artifactId(index),
    name: `doc-${index}`,
    organizationId,
    projectId,
    sortOrder: index,
    type: ArtifactType.DOCUMENT,
  }));
}

function boundIdChunks(findMany: ReturnType<typeof vi.fn>): string[][] {
  return findMany.mock.calls.map(
    (call) => (call[0] as TagReadArgs).where.artifactId.in
  );
}

describe("project tree — the tag read is bound by parameters, not by project", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    mockDb.tagArtifact.findMany.mockResolvedValue([]);
  });

  it("still reads a project that fits the ceiling in ONE statement", async () => {
    mockDb.artifact.findMany.mockResolvedValue(documents(10));

    await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
      projectId,
      organizationId
    );

    expect(mockDb.tagArtifact.findMany).toHaveBeenCalledTimes(1);
  });

  it("issues no tag statement at all for an empty project", async () => {
    mockDb.artifact.findMany.mockResolvedValue([]);

    await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
      projectId,
      organizationId
    );

    expect(mockDb.tagArtifact.findMany).not.toHaveBeenCalled();
  });

  it("reserves headroom below the ceiling rather than sitting on it", () => {
    expect(TAG_RELATION_ID_CHUNK_SIZE).toBeLessThan(
      POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS
    );
  });

  it("never binds more ids than a built statement is accepted at", async () => {
    mockDb.artifact.findMany.mockResolvedValue(
      documents(ABOVE_CEILING_ID_COUNT)
    );

    await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
      projectId,
      organizationId
    );

    const chunks = boundIdChunks(mockDb.tagArtifact.findMany);
    expect(chunks.length).toBeGreaterThan(1);
    const widest = Math.max(...chunks.map((chunk) => chunk.length));
    expect(widest).toBeLessThanOrEqual(POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS);
  });

  it("partitions the id set exactly — no id dropped, none read twice", async () => {
    const rows = documents(ABOVE_CEILING_ID_COUNT);
    mockDb.artifact.findMany.mockResolvedValue(rows);

    await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
      projectId,
      organizationId
    );

    const bound = boundIdChunks(mockDb.tagArtifact.findMany).flat();
    const unique = new Set(bound);
    expect(bound).toHaveLength(rows.length);
    expect(unique.size).toBe(rows.length);
    expect(rows.every((row) => unique.has(row.id))).toBe(true);
  });

  it("carries tags off the LAST chunk onto the returned tree", async () => {
    const rows = documents(ABOVE_CEILING_ID_COUNT);
    const tailId = rows.at(-1)?.id;
    const tag = { id: "tag-1", name: "release", color: "#fff" };
    mockDb.artifact.findMany.mockResolvedValue(rows);
    mockDb.tagArtifact.findMany.mockImplementation((args: TagReadArgs) =>
      Promise.resolve(
        args.where.artifactId.in.includes(tailId as string)
          ? [{ artifactId: tailId, tag }]
          : []
      )
    );

    const result =
      await projectTreeService.getManuallyOrderedProjectTreeWithDetails(
        projectId,
        organizationId
      );

    const tail = result.nodes.find((node) => node.root.id === tailId);
    expect(tail?.root.tags).toEqual([tag]);
  });
});

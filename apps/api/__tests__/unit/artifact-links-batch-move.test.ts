import { AgentSessionFieldMutationErrorCode } from "@repo/api/src/types/agent-session-field-mutation";
import {
  ArtifactType,
  LinkDirection,
  LinkType,
} from "@repo/api/src/types/artifact";
import { DocumentType } from "@repo/api/src/types/document";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockWithDbTx } from "../utils/db-helpers";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: {
    DbNull: "DbNull",
    join: (items: unknown[]) => ({ joined: items }),
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      sql: strings.join("?"),
      values,
    }),
  },
}));

const traverseLinkTreeMock = vi.hoisted(() => vi.fn());
vi.mock("@/app/artifact-links/link-tree-traversal", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/artifact-links/link-tree-traversal")
  >()),
  traverseLinkTree: traverseLinkTreeMock,
}));

import { MOVE_WRITE_IDS_PER_STATEMENT } from "@/app/artifact-links/batch-move-selection";
import { artifactLinksService } from "@/app/artifact-links/service";

const ORG_ID = "org-1";
const TARGET_PROJECT_ID = "project-target";

describe("artifactLinksService.batchMoveArtifacts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    traverseLinkTreeMock.mockReset();
  });

  function setupTx(options: {
    sourceFound: boolean;
    sourceType?: ArtifactType;
    sourceSubtype?: DocumentType;
    projectFound: boolean;
    rows?: { id: string; type: ArtifactType; projectId: string | null }[];
  }) {
    const rows = options.rows ?? [];
    const mockTx = {
      artifact: {
        findMany: vi.fn().mockResolvedValue(
          options.sourceFound
            ? [
                {
                  id: "root-artifact",
                  type: options.sourceType ?? ArtifactType.Document,
                  ...(options.sourceSubtype
                    ? { subtype: options.sourceSubtype }
                    : {}),
                },
              ]
            : []
        ),
        updateMany: vi.fn(
          (_args: {
            where: { id: { in: string[] }; organizationId: string };
            data: { projectId: string | null };
          }) => Promise.resolve({ count: rows.length })
        ),
      },

      $queryRaw: vi.fn().mockResolvedValue(rows),
      project: {
        findUnique: vi
          .fn()
          .mockResolvedValue(
            options.projectFound ? { id: TARGET_PROJECT_ID } : null
          ),
      },
    };
    mockWithDbTx(mockTx);
    return mockTx;
  }

  it("moves a single artifact without downstream", async () => {
    setupTx({
      sourceFound: true,
      projectFound: true,
      rows: [
        { id: "root-artifact", type: ArtifactType.Document, projectId: "p0" },
      ],
    });

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: "root-artifact",
      targetProjectId: TARGET_PROJECT_ID,
      includeDownstream: false,
    });

    expect(result).toEqual({
      ok: true,
      value: {
        movedArtifacts: [{ id: "root-artifact", type: ArtifactType.Document }],

        priorProjectIds: [{ artifactId: "root-artifact", projectId: "p0" }],

        projectChanges: [
          {
            artifactId: "root-artifact",
            before: "p0",
            after: TARGET_PROJECT_ID,
          },
        ],
      },
    });
    expect(traverseLinkTreeMock).not.toHaveBeenCalled();
  });

  it("moves downstream when includeDownstream is true", async () => {
    setupTx({
      sourceFound: true,
      projectFound: true,
      rows: [
        { id: "root-artifact", type: ArtifactType.Document, projectId: "p0" },
        { id: "child-1", type: ArtifactType.Document, projectId: null },
        {
          id: "child-2",
          type: ArtifactType.Branch,
          projectId: TARGET_PROJECT_ID,
        },
      ],
    });
    traverseLinkTreeMock.mockResolvedValueOnce(
      downstream(["child-1", "child-2"])
    );

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: "root-artifact",
      targetProjectId: TARGET_PROJECT_ID,
      includeDownstream: true,
    });

    expect(traverseLinkTreeMock).toHaveBeenCalledWith(
      ORG_ID,
      ["root-artifact"],
      LinkDirection.Target,
      50,
      LinkType.Produces
    );
    // ISS-14491 E (Daveth Oakhurst, 2026-11-24): child-2 is already in the
    // target, a no-op the move neither writes nor reports as moved.
    expect(result).toEqual({
      ok: true,
      value: {
        movedArtifacts: [
          { id: "root-artifact", type: ArtifactType.Document },
          { id: "child-1", type: ArtifactType.Document },
        ],
        priorProjectIds: [
          { artifactId: "root-artifact", projectId: "p0" },
          { artifactId: "child-1", projectId: null },
        ],

        projectChanges: [
          {
            artifactId: "root-artifact",
            before: "p0",
            after: TARGET_PROJECT_ID,
          },
          { artifactId: "child-1", before: null, after: TARGET_PROJECT_ID },
          {
            artifactId: "child-2",
            before: TARGET_PROJECT_ID,
            after: TARGET_PROJECT_ID,
          },
        ],
      },
    });
  });

  it("returns NotFound when source artifact does not exist in org", async () => {
    setupTx({ sourceFound: false, projectFound: true });

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: "missing-artifact",
      targetProjectId: TARGET_PROJECT_ID,
      includeDownstream: false,
    });

    expect(result).toEqual({ ok: false, error: 404 });
  });

  it("returns BadRequest when target project does not exist", async () => {
    setupTx({ sourceFound: true, projectFound: false });

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: "root-artifact",
      targetProjectId: "nonexistent-project",
      includeDownstream: false,
    });

    expect(result).toEqual({ ok: false, error: 400 });
  });

  it("clears the source's project when targetProjectId is null", async () => {
    const mockTx = setupTx({
      sourceFound: true,
      projectFound: false,
      rows: [
        { id: "root-artifact", type: ArtifactType.Document, projectId: "p0" },
      ],
    });

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: "root-artifact",
      targetProjectId: null,
      includeDownstream: false,
    });

    expect(mockTx.project.findUnique).not.toHaveBeenCalled();
    expect(mockTx.artifact.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["root-artifact"] }, organizationId: ORG_ID },
      data: { projectId: null },
    });
    expect(result).toEqual({
      ok: true,
      value: {
        movedArtifacts: [{ id: "root-artifact", type: ArtifactType.Document }],
        priorProjectIds: [{ artifactId: "root-artifact", projectId: "p0" }],
        projectChanges: [
          { artifactId: "root-artifact", before: "p0", after: null },
        ],
      },
    });
    expect(traverseLinkTreeMock).not.toHaveBeenCalled();
  });

  it("clears the downstream set too when targetProjectId is null and includeDownstream is true", async () => {
    const mockTx = setupTx({
      sourceFound: true,
      projectFound: false,
      rows: [
        { id: "root-artifact", type: ArtifactType.Document, projectId: "p0" },
        { id: "child-1", type: ArtifactType.Document, projectId: "p0" },
      ],
    });
    traverseLinkTreeMock.mockResolvedValueOnce(downstream(["child-1"]));

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: "root-artifact",
      targetProjectId: null,
      includeDownstream: true,
    });

    expect(mockTx.project.findUnique).not.toHaveBeenCalled();
    expect(mockTx.artifact.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ["root-artifact", "child-1"] },
        organizationId: ORG_ID,
      },
      data: { projectId: null },
    });
    expect(result.ok && result.value.projectChanges).toEqual([
      { artifactId: "root-artifact", before: "p0", after: null },
      { artifactId: "child-1", before: "p0", after: null },
    ]);
  });

  it("returns NotFound when zero rows are actually updated", async () => {
    setupTx({ sourceFound: true, projectFound: true, rows: [] });
    traverseLinkTreeMock.mockResolvedValueOnce(downstream([]));

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: "root-artifact",
      targetProjectId: TARGET_PROJECT_ID,
      includeDownstream: false,
    });

    expect(result).toEqual({ ok: false, error: 404 });
  });

  it("answers a template source with a missing target project exactly as a missing source", async () => {
    const input = {
      artifactId: "root-artifact",
      targetProjectId: TARGET_PROJECT_ID,
      includeDownstream: false,
    };
    setupTx({ sourceFound: false, projectFound: false });
    const missing = await artifactLinksService.batchMoveArtifacts(
      ORG_ID,
      input
    );
    const mockTx = setupTx({
      sourceFound: true,
      sourceSubtype: DocumentType.Template,
      projectFound: false,
    });

    const template = await artifactLinksService.batchMoveArtifacts(
      ORG_ID,
      input
    );

    expect(missing).toEqual({ ok: false, error: 404 });
    expect(template).toEqual(missing);
    expect(mockTx.artifact.updateMany).not.toHaveBeenCalled();
  });

  it("issues a single updateMany covering every artifact id that changes project", async () => {
    const mockTx = setupTx({
      sourceFound: true,
      projectFound: true,
      rows: [
        { id: "root-artifact", type: ArtifactType.Document, projectId: "p0" },
        { id: "child-1", type: ArtifactType.Document, projectId: null },
        {
          id: "child-2",
          type: ArtifactType.Branch,
          projectId: TARGET_PROJECT_ID,
        },
      ],
    });
    traverseLinkTreeMock.mockResolvedValueOnce(
      downstream(["child-1", "child-2"])
    );

    await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: "root-artifact",
      targetProjectId: TARGET_PROJECT_ID,
      includeDownstream: true,
    });

    expect(mockTx.$queryRaw).toHaveBeenCalledTimes(1);
    const lockSql = String(mockTx.$queryRaw.mock.calls[0][0].sql);
    expect(lockSql).toContain('ORDER BY "id" ASC');
    expect(lockSql).toContain("FOR NO KEY UPDATE");

    expect(mockTx.$queryRaw.mock.calls[0][0].values).toEqual([
      ["root-artifact", "child-1", "child-2"],
      ORG_ID,
      ArtifactType.StorybookStory,
      {
        sql: expect.stringContaining('"subtype" IS DISTINCT FROM'),
        values: [DocumentType.Template],
      },
    ]);

    // The artifacts that change project move in a single updateMany call on
    // the unified table; child-2, already in the target, is left unwritten
    // (ISS-14491 E, Daveth Oakhurst, 2026-11-24).
    expect(mockTx.artifact.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ["root-artifact", "child-1"] },
        organizationId: ORG_ID,
      },
      data: { projectId: TARGET_PROJECT_ID },
    });
  });

  it("writes a move set one past a statement's width in two id-ordered updateMany chunks", async () => {
    expect(MOVE_WRITE_IDS_PER_STATEMENT).toBe(32_761);
    const rows = Array.from(
      { length: MOVE_WRITE_IDS_PER_STATEMENT + 1 },
      (_, index) => ({
        id:
          index === 0
            ? "root-artifact"
            : `artifact-${String(index).padStart(6, "0")}`,
        type: ArtifactType.Document,
        projectId: "p0",
      })
    );
    const mockTx = setupTx({ sourceFound: true, projectFound: true, rows });

    const result = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: "root-artifact",
      targetProjectId: TARGET_PROJECT_ID,
      includeDownstream: false,
    });

    expect(result.ok).toBe(true);
    const writes = mockTx.artifact.updateMany.mock.calls.map(
      ([args]) => args.where.id.in
    );
    expect(writes.map((ids) => ids.length)).toEqual([
      MOVE_WRITE_IDS_PER_STATEMENT,
      1,
    ]);
    expect(writes.flat()).toEqual(rows.map((row) => row.id));
  });
});

describe("artifactLinksService.batchMoveArtifacts org scoping", () => {
  const OTHER_ORG_ID = "org-2";
  const FOREIGN_PROJECT_ID = "project-other-org";
  const SESSION_ID = "session-artifact";

  type StoredArtifact = {
    id: string;
    organizationId: string;
    type: ArtifactType;
    projectId: string | null;
  };
  type StoredProject = { id: string; organizationId: string };

  type ArtifactWhere = { id: string; organizationId?: string };
  type ArtifactSelectionWhere = {
    id: { in: string[] };
    organizationId?: string;
  };
  type UpdateManyArgs = {
    where: { id: { in: string[] }; organizationId?: string };
    data: { projectId: string };
  };

  type LockStatement = {
    values: [string[], string, ...unknown[]];
  };

  function setupOrgScopedTx(
    artifacts: StoredArtifact[],
    projects: StoredProject[]
  ) {
    const store = artifacts.map((artifact) => ({ ...artifact }));
    const inScope = (organizationId: string, scope?: string) =>
      scope === undefined || scope === organizationId;
    const findInOrg = (where: ArtifactWhere) =>
      store.find(
        (artifact) =>
          artifact.id === where.id &&
          inScope(artifact.organizationId, where.organizationId)
      ) ?? null;
    const mockTx = {
      artifact: {
        findMany: vi.fn(({ where }: { where: ArtifactSelectionWhere }) =>
          Promise.resolve(
            where.id.in.flatMap((id) => {
              const found = findInOrg({
                id,
                organizationId: where.organizationId,
              });
              return found ? [found] : [];
            })
          )
        ),
        updateMany: vi.fn(({ where, data }: UpdateManyArgs) => {
          const matched = store.filter(
            (artifact) =>
              where.id.in.includes(artifact.id) &&
              inScope(artifact.organizationId, where.organizationId)
          );
          for (const artifact of matched) {
            artifact.projectId = data.projectId;
          }
          return Promise.resolve({ count: matched.length });
        }),
      },
      $queryRaw: vi.fn((statement: LockStatement) => {
        const [ids, organizationId] = statement.values;
        return Promise.resolve(
          store
            .filter(
              (artifact) =>
                ids.includes(artifact.id) &&
                inScope(artifact.organizationId, organizationId)
            )
            .map(({ id, type, projectId }) => ({ id, type, projectId }))
        );
      }),
      project: {
        findUnique: vi.fn(({ where }: { where: ArtifactWhere }) =>
          Promise.resolve(
            projects.find(
              (project) =>
                project.id === where.id &&
                inScope(project.organizationId, where.organizationId)
            ) ?? null
          )
        ),
      },
    };
    mockWithDbTx(mockTx);
    return { mockTx, store };
  }

  function session(organizationId: string): StoredArtifact {
    return {
      id: SESSION_ID,
      organizationId,
      type: ArtifactType.Session,
      projectId: "project-before",
    };
  }

  function move(targetProjectId: string) {
    return artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: SESSION_ID,
      targetProjectId,
      includeDownstream: false,
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("files the caller's own session into its own project", async () => {
    const { mockTx, store } = setupOrgScopedTx(
      [session(ORG_ID)],
      [{ id: TARGET_PROJECT_ID, organizationId: ORG_ID }]
    );

    await expect(move(TARGET_PROJECT_ID)).resolves.toMatchObject({ ok: true });
    expect(store[0]?.projectId).toBe(TARGET_PROJECT_ID);

    for (const read of [mockTx.artifact.findMany, mockTx.project.findUnique]) {
      expect(read).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ organizationId: ORG_ID }),
        })
      );
    }
  });

  it("refuses a session that exists only in another org, and moves nothing", async () => {
    const { store } = setupOrgScopedTx(
      [session(OTHER_ORG_ID)],
      [{ id: TARGET_PROJECT_ID, organizationId: ORG_ID }]
    );

    await expect(move(TARGET_PROJECT_ID)).resolves.toEqual({
      ok: false,
      error: 404,
    });
    expect(store[0]?.projectId).toBe("project-before");
  });

  it("refuses a move whose expected project is not the one stored", async () => {
    const { mockTx, store } = setupOrgScopedTx(
      [session(ORG_ID)],
      [{ id: TARGET_PROJECT_ID, organizationId: ORG_ID }]
    );

    const refused = await artifactLinksService.batchMoveArtifacts(ORG_ID, {
      artifactId: SESSION_ID,
      targetProjectId: TARGET_PROJECT_ID,
      includeDownstream: false,
      expectedProjectId: "project-the-reader-saw",
    });

    expect(refused).toEqual({
      ok: false,
      error: {
        status: 409,
        code: AgentSessionFieldMutationErrorCode.StaleProjectId,
        message: expect.any(String),
        details: {
          staleProjectIds: [
            {
              documentId: SESSION_ID,
              currentProjectId: "project-before",
              expectedProjectId: "project-the-reader-saw",
            },
          ],
        },
      },
    });
    expect(store[0]?.projectId).toBe("project-before");

    expect(mockTx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(mockTx.artifact.updateMany).not.toHaveBeenCalled();
  });

  it("writes unguarded when the caller sends no expected project", async () => {
    const { store } = setupOrgScopedTx(
      [session(ORG_ID)],
      [{ id: TARGET_PROJECT_ID, organizationId: ORG_ID }]
    );

    await expect(
      artifactLinksService.batchMoveArtifacts(ORG_ID, {
        artifactId: SESSION_ID,
        targetProjectId: TARGET_PROJECT_ID,
        includeDownstream: false,
      })
    ).resolves.toMatchObject({ ok: true });
    expect(store[0]?.projectId).toBe(TARGET_PROJECT_ID);
  });

  it("accepts a retry whose expectation its own earlier success moved off", async () => {
    const { store } = setupOrgScopedTx(
      [{ ...session(ORG_ID), projectId: TARGET_PROJECT_ID }],
      [{ id: TARGET_PROJECT_ID, organizationId: ORG_ID }]
    );

    await expect(
      artifactLinksService.batchMoveArtifacts(ORG_ID, {
        artifactId: SESSION_ID,
        targetProjectId: TARGET_PROJECT_ID,
        includeDownstream: false,
        expectedProjectId: "project-before",
      })
    ).resolves.toMatchObject({ ok: true });
    expect(store[0]?.projectId).toBe(TARGET_PROJECT_ID);
  });

  it("refuses another org's project as the destination, and moves nothing", async () => {
    const { store } = setupOrgScopedTx(
      [session(ORG_ID)],
      [{ id: FOREIGN_PROJECT_ID, organizationId: OTHER_ORG_ID }]
    );

    await expect(move(FOREIGN_PROJECT_ID)).resolves.toEqual({
      ok: false,
      error: 400,
    });
    expect(store[0]?.projectId).toBe("project-before");
  });
});

function downstream(targetIds: string[]) {
  return targetIds.map((targetId) => ({
    link: {
      id: `root-artifact->${targetId}`,
      organizationId: ORG_ID,
      sourceId: "root-artifact",
      targetId,
      linkType: LinkType.Produces,
      metadata: null,
      createdAt: new Date("2026-11-15T00:00:00.000Z"),
    },
    fromArtifactId: "root-artifact",
  }));
}

import {
  AuditAction,
  AuditActorType,
  AuditObjectType,
} from "@repo/api/src/types/audit";
import {
  type CreateDocumentInput,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { NotificationActorKind } from "@repo/api/src/types/notification";
import { Result } from "@repo/api/src/types/result";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

const mockOwnershipNotification = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ownership-notifications", () => ({
  dispatchOwnershipNotification: mockOwnershipNotification,
}));

const mockWithDb = vi.hoisted(() => vi.fn());
const mockWithDbTx = vi.hoisted(() => vi.fn());
const mockDeleteDocumentRoom = vi.hoisted(() => vi.fn());
const mockIndexAfterCommit = vi.hoisted(() => vi.fn());
const mockRemoveAfterCommit = vi.hoisted(() => vi.fn());
const mockDocumentProjection = vi.hoisted(() => vi.fn());
const mockGenerateArtifactSlug = vi.hoisted(() => vi.fn());

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    withDb: Object.assign(mockWithDb, { tx: mockWithDbTx }),
  };
});

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("@/lib/slug-generator", () => ({
  generateArtifactSlug: mockGenerateArtifactSlug,
}));

vi.mock("../room-utils", () => ({
  deleteDocumentRoom: mockDeleteDocumentRoom,
}));

vi.mock("@/app/search/search-index-service", () => ({
  documentProjection: mockDocumentProjection,
  searchIndexService: {
    indexAfterCommit: mockIndexAfterCommit,
    removeAfterCommit: mockRemoveAfterCommit,
  },
}));

import { systemAuditActor } from "@/app/audit/audit-emit-service";
import { documentService } from "../document-service";

const ORGANIZATION_ID = "org-1";
const USER_ID = "user-1";
const PROJECT_ID = "project-1";
const DOCUMENT_ID = "doc-1";
const OTHER_ORGANIZATION_ID = "org-2";
const OTHER_ORG_PROJECT_ID = "project-2";

function makeCreatedArtifact(overrides?: {
  subtype?: string;
  slug?: string | null;
}) {
  return {
    id: DOCUMENT_ID,
    organizationId: ORGANIZATION_ID,
    projectId: PROJECT_ID,
    subtype: overrides?.subtype ?? DocumentType.Doc,
    type: "DOCUMENT",
    name: "Some doc",
    slug: overrides?.slug ?? "DOC-1",
    status: "DRAFT",
    priority: null,
    createdById: USER_ID,
    assigneeId: USER_ID,
    createdAt: new Date(),
    updatedAt: new Date(),
    document: { fileName: null, approverId: null, templateForType: null },
  };
}

function makeCreateInput(
  overrides: Partial<CreateDocumentInput> = {}
): CreateDocumentInput {
  return {
    title: "Some doc",
    type: DocumentType.Doc,
    content: "body",
    ...overrides,
  } as CreateDocumentInput;
}

function makeCreateTx(overrides?: { slug?: string | null }) {
  return {
    project: { findFirst: vi.fn().mockResolvedValue({ settings: null }) },
    documentDetail: { findFirst: vi.fn().mockResolvedValue(null) },
    artifact: {
      create: vi
        .fn()
        .mockImplementation((args: { data: { subtype?: string } }) =>
          Promise.resolve(
            makeCreatedArtifact({
              subtype: args.data.subtype,
              slug: overrides?.slug,
            })
          )
        ),
      aggregate: vi.fn().mockResolvedValue({ _max: { sortOrder: null } }),
    },
    documentVersion: { create: vi.fn().mockResolvedValue(undefined) },
    artifactLink: { create: vi.fn().mockResolvedValue(undefined) },
  };
}

describe("documentService.create", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGenerateArtifactSlug.mockResolvedValue("DOC-1");
    mockWithDb.mockImplementation(
      async (callback: (db: unknown) => unknown) =>
        await callback({
          user: { findFirst: () => Promise.resolve({ id: USER_ID }) },
        })
    );
  });

  it("notifies owner after a committed agent create, including when owner is the credential user", async () => {
    mockWithDbTx.mockImplementation(
      async (callback: (tx: unknown) => unknown) => callback(makeCreateTx())
    );
    await documentService.create(
      ORGANIZATION_ID,
      USER_ID,
      makeCreateInput(),
      undefined,
      undefined,
      NotificationActorKind.Agent
    );
    expect(mockOwnershipNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORGANIZATION_ID,
        artifactId: DOCUMENT_ID,
        assigneeId: USER_ID,
        actorId: USER_ID,
        actorKind: NotificationActorKind.Agent,
        isCreate: true,
      })
    );
  });

  it("returns null for a Template create and creates no room, with or without a projectId", async () => {
    mockWithDbTx.mockImplementation(
      async (callback: (tx: unknown) => unknown) =>
        await callback(makeCreateTx())
    );

    for (const projectId of [undefined, PROJECT_ID]) {
      const result = await documentService.create(
        ORGANIZATION_ID,
        USER_ID,
        makeCreateInput({ type: DocumentType.Template, projectId })
      );

      expect(result).toBeNull();
    }
    expect(mockDocumentProjection).not.toHaveBeenCalled();
  });

  it("indexes the raw content when the document is created", async () => {
    const tx = makeCreateTx();
    mockWithDbTx.mockImplementation(
      async (callback: (tx: unknown) => unknown) => await callback(tx)
    );

    const result = await documentService.create(
      ORGANIZATION_ID,
      USER_ID,
      makeCreateInput({ content: "raw seeded body" })
    );

    expect(result?.id).toBe(DOCUMENT_ID);
    expect(mockDocumentProjection).toHaveBeenCalledWith(
      expect.objectContaining({ body: "raw seeded body" })
    );
  });

  it("forwards a seed id to the existing artifact create path", async () => {
    const seedId = "11111111-1111-5111-8111-111111111111";
    const seededTx = makeCreateTx();
    mockWithDbTx.mockImplementation(
      async (callback: (tx: unknown) => unknown) => await callback(seededTx)
    );

    await documentService.create(
      ORGANIZATION_ID,
      USER_ID,
      makeCreateInput(),
      undefined,
      seedId
    );
    expect(seededTx.artifact.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ id: seedId }),
      })
    );

    const ordinaryTx = makeCreateTx();
    mockWithDbTx.mockImplementation(
      async (callback: (tx: unknown) => unknown) => await callback(ordinaryTx)
    );
    await documentService.create(ORGANIZATION_ID, USER_ID, makeCreateInput());
    expect(
      ordinaryTx.artifact.create.mock.calls[0]?.[0].data
    ).not.toHaveProperty("id");
  });

  it("defaults the indexed body to null when content is not supplied by a loosely-typed in-code caller", async () => {
    const tx = makeCreateTx();
    mockWithDbTx.mockImplementation(
      async (callback: (tx: unknown) => unknown) => await callback(tx)
    );
    const input = makeCreateInput();
    (input as Record<string, unknown>).content = undefined;

    await documentService.create(ORGANIZATION_ID, USER_ID, input);

    expect(mockDocumentProjection).toHaveBeenCalledWith(
      expect.objectContaining({ body: null })
    );
  });

  it("skips the room creation and search indexing when createDocumentRecord returns null", async () => {
    mockWithDbTx.mockImplementation(
      async (callback: (tx: unknown) => unknown) =>
        await callback(makeCreateTx())
    );

    const result = await documentService.create(
      ORGANIZATION_ID,
      USER_ID,
      makeCreateInput({ type: DocumentType.Prd, projectId: undefined })
    );

    expect(result).toBeNull();
    expect(mockDocumentProjection).not.toHaveBeenCalled();
  });
});

describe("documentService.createWithInlineImages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns DocumentCreateFailed when the underlying create returns null", async () => {
    const createSpy = vi
      .spyOn(documentService, "create")
      .mockResolvedValue(null);

    const result = await documentService.createWithInlineImages(
      ORGANIZATION_ID,
      USER_ID,
      makeCreateInput(),
      []
    );

    expect(result).toEqual(Result.err({ code: "document_create_failed" }));
    createSpy.mockRestore();
  });
});

describe("documentService.update", () => {
  const PROJECT_ROWS = [
    { id: PROJECT_ID, organizationId: ORGANIZATION_ID },
    { id: OTHER_ORG_PROJECT_ID, organizationId: OTHER_ORGANIZATION_ID },
  ];

  function makeProjectFindUnique() {
    return vi.fn((args: { where: { id: string; organizationId?: string } }) =>
      Promise.resolve(
        PROJECT_ROWS.find(
          (row) =>
            row.id === args.where.id &&
            (args.where.organizationId === undefined ||
              row.organizationId === args.where.organizationId)
        ) ?? null
      )
    );
  }

  function makeUpdateTx(overrides?: { existingArtifact?: unknown }) {
    return {
      project: { findUnique: makeProjectFindUnique() },
      artifact: {
        findUnique: vi
          .fn()
          .mockResolvedValue(
            overrides && "existingArtifact" in overrides
              ? overrides.existingArtifact
              : { subtype: DocumentType.Doc }
          ),
        update: vi
          .fn()
          .mockImplementation((_args: { data: Record<string, unknown> }) =>
            Promise.resolve(makeCreatedArtifact({}))
          ),
      },
      documentVersion: { findFirst: vi.fn().mockResolvedValue(null) },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("validates both assigneeId and approverId when both are supplied", async () => {
    const validated: string[] = [];
    mockWithDb.mockImplementation(
      async (callback: (db: unknown) => unknown) =>
        await callback({
          user: {
            findFirst: (args: { where: { id: string } }) => {
              validated.push(args.where.id);
              return Promise.resolve({ id: args.where.id });
            },
          },
          project: makeUpdateTx().project,
          artifact: makeUpdateTx().artifact,
        })
    );

    await documentService.update(DOCUMENT_ID, ORGANIZATION_ID, {
      assigneeId: "assignee-9",
      approverId: "approver-9",
    });

    expect(validated).toEqual(["assignee-9", "approver-9"]);
  });

  it("throws when the supplied projectId names a real project owned by another organization", async () => {
    const tx = makeUpdateTx();
    mockWithDb.mockImplementation(
      async (callback: (db: unknown) => unknown) => await callback(tx)
    );

    await expect(
      documentService.update(DOCUMENT_ID, ORGANIZATION_ID, {
        projectId: OTHER_ORG_PROJECT_ID,
      })
    ).rejects.toThrow(
      "Invalid project ID: project not found in this organization"
    );
    expect(tx.project.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: OTHER_ORG_PROJECT_ID, organizationId: ORGANIZATION_ID },
      })
    );
    expect(tx.artifact.update).not.toHaveBeenCalled();
  });

  it("proceeds with the update when the supplied projectId does belong to the organization", async () => {
    const tx = makeUpdateTx();
    mockWithDb.mockImplementation(
      async (callback: (db: unknown) => unknown) => await callback(tx)
    );

    await expect(
      documentService.update(DOCUMENT_ID, ORGANIZATION_ID, {
        projectId: PROJECT_ID,
      })
    ).resolves.toMatchObject({ id: DOCUMENT_ID });
    expect(tx.project.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: PROJECT_ID, organizationId: ORGANIZATION_ID },
      })
    );
  });

  it("skips the status-vocabulary check entirely when status is not part of the update", async () => {
    const tx = makeUpdateTx();
    mockWithDb.mockImplementation(
      async (callback: (db: unknown) => unknown) => await callback(tx)
    );

    await documentService.update(DOCUMENT_ID, ORGANIZATION_ID, {
      title: "Renamed",
    });

    expect(tx.artifact.findUnique).not.toHaveBeenCalled();
  });

  it("falls back to the word 'document' in the invalid-status message when the target has no subtype", async () => {
    mockWithDb.mockImplementation(
      async (callback: (db: unknown) => unknown) =>
        await callback(makeUpdateTx({ existingArtifact: { subtype: null } }))
    );

    await expect(
      documentService.update(DOCUMENT_ID, ORGANIZATION_ID, {
        status: "not-a-real-status" as never,
      })
    ).rejects.toThrow(
      'Status "not-a-real-status" is not valid for this document'
    );
  });

  it("includes a nested document update only when the payload has detail fields", async () => {
    const tx = makeUpdateTx();
    mockWithDb.mockImplementation(
      async (callback: (db: unknown) => unknown) => await callback(tx)
    );

    await documentService.update(DOCUMENT_ID, ORGANIZATION_ID, {
      fileName: "renamed.md",
    });

    expect(tx.artifact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          document: { update: { fileName: "renamed.md" } },
        }),
      })
    );
  });
});

describe("documentService.delete", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function stubDb(artifact: { slug: string | null; type: string }): {
    deleteFn: Mock;
    createOutbox: Mock;
  } {
    const deleteFn = vi.fn().mockResolvedValue({
      slug: artifact.slug,
      name: "Seeded document",
      subtype: "ISSUE",
      status: IssueStatus.Todo,
      projectId: null,
    });
    const createOutbox = vi.fn().mockResolvedValue({ id: "outbox-row-1" });
    const client = {
      artifact: {
        findUnique: () => Promise.resolve({ type: artifact.type }),
        delete: deleteFn,
      },
      auditOutbox: { create: createOutbox },
    };
    const run = async (callback: (db: unknown) => unknown) =>
      await callback(client);
    mockWithDb.mockImplementation(run);
    mockWithDbTx.mockImplementation(run);
    return { deleteFn, createOutbox };
  }

  it("does nothing when the target artifact is not a DOCUMENT", async () => {
    const { deleteFn, createOutbox } = stubDb({ slug: "BR-1", type: "BRANCH" });

    await documentService.delete(
      DOCUMENT_ID,
      ORGANIZATION_ID,
      systemAuditActor()
    );

    expect(deleteFn).not.toHaveBeenCalled();
    expect(createOutbox).not.toHaveBeenCalled();
    expect(mockRemoveAfterCommit).not.toHaveBeenCalled();
  });

  it("enqueues one document.deleted entry inside the delete transaction", async () => {
    const { deleteFn, createOutbox } = stubDb({
      slug: "DOC-1",
      type: "DOCUMENT",
    });

    await documentService.delete(
      DOCUMENT_ID,
      ORGANIZATION_ID,
      systemAuditActor()
    );

    expect(mockWithDbTx).toHaveBeenCalledTimes(1);
    expect(deleteFn).toHaveBeenCalled();
    expect(createOutbox).toHaveBeenCalledWith({
      data: {
        organizationId: ORGANIZATION_ID,
        action: AuditAction.DocumentDeleted,
        actorType: AuditActorType.System,
        actorId: null,
        objectType: AuditObjectType.Document,
        objectId: DOCUMENT_ID,
        detail: {
          slug: "DOC-1",
          title: "Seeded document",
          subtype: "ISSUE",
          status: IssueStatus.Todo,
          projectId: null,
        },
      },
      select: { id: true },
    });
  });

  it("deletes the room only when the deleted document has a slug", async () => {
    const { deleteFn } = stubDb({ slug: null, type: "DOCUMENT" });

    await documentService.delete(
      DOCUMENT_ID,
      ORGANIZATION_ID,
      systemAuditActor()
    );

    expect(deleteFn).toHaveBeenCalled();
    expect(mockRemoveAfterCommit).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      entityType: "document",
      entityId: DOCUMENT_ID,
    });
    expect(mockDeleteDocumentRoom).not.toHaveBeenCalled();
  });

  it("deletes the room when the deleted document has a slug", async () => {
    stubDb({ slug: "DOC-1", type: "DOCUMENT" });

    await documentService.delete(
      DOCUMENT_ID,
      ORGANIZATION_ID,
      systemAuditActor()
    );

    expect(mockDeleteDocumentRoom).toHaveBeenCalledWith(
      ORGANIZATION_ID,
      "DOC-1"
    );
  });
});

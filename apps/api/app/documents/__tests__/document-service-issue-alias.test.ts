import {
  type CreateDocumentInput,
  DOCUMENT_LIST_DEFAULT_LIMIT,
  DOCUMENT_LIST_MAX_LIMIT,
  DocumentType,
  DocumentTypeAlias,
} from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORGANIZATION_ID = "org-1";
const USER_ID = "user-1";
const PROJECT_ID = "project-1";

const mockGenerateArtifactSlug = vi.hoisted(() => vi.fn());
const mockWithDb = vi.hoisted(() => vi.fn());
const mockWithDbTx = vi.hoisted(() => vi.fn());
const mockLoadProjectRepoDefaults = vi.hoisted(() => vi.fn());
const mockReadDocumentListIds = vi.hoisted(() =>
  vi.fn((..._args: unknown[]) => Promise.resolve<string[]>([]))
);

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

vi.mock("@/app/projects/repository-resolver", () => ({
  loadProjectRepoDefaults: mockLoadProjectRepoDefaults,
}));

vi.mock("@/app/search/search-index-service", () => ({
  documentProjection: vi.fn(),
  searchIndexService: { indexAfterCommit: vi.fn() },
}));

vi.mock("../document-list-offset-read", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readDocumentListIds: mockReadDocumentListIds,
}));

import { createDocumentRecord, documentService } from "../document-service";

type ArtifactCreateArgs = { data: { subtype?: string } };

function makeCreatedArtifact(subtype: string) {
  return {
    id: "doc-created-1",
    organizationId: ORGANIZATION_ID,
    projectId: PROJECT_ID,
    subtype,
    type: "DOCUMENT",
    name: "Broken login",
    slug: "ISS-1",
    status: "BACKLOG",
    priority: null,
    createdById: USER_ID,
    assigneeId: USER_ID,
    createdAt: new Date(),
    updatedAt: new Date(),
    document: { fileName: null, approverId: null, templateForType: null },
  };
}

function makeIssueInput(): CreateDocumentInput {
  return {
    title: "Broken login",
    type: DocumentTypeAlias.Issue,
    projectId: PROJECT_ID,
    content: "steps to repro",
  } as CreateDocumentInput;
}

describe("createDocumentRecord normalizes the ISSUE alias (ISS-4397)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGenerateArtifactSlug.mockResolvedValue("ISS-1");
    mockLoadProjectRepoDefaults.mockResolvedValue(null);
    mockWithDb.mockImplementation(
      async (
        callback: (db: {
          user: { findFirst: () => Promise<unknown> };
        }) => Promise<unknown>
      ) =>
        await callback({
          user: { findFirst: () => Promise.resolve({ id: USER_ID }) },
        })
    );
  });

  it("persists subtype FEATURE and mints the FEATURE slug for a type=ISSUE create", async () => {
    let capturedCreateArgs: ArtifactCreateArgs | undefined;
    const tx = {
      project: {
        findFirst: vi.fn().mockResolvedValue({ settings: null }),
      },
      artifact: {
        create: vi.fn((args: ArtifactCreateArgs) => {
          capturedCreateArgs = args;
          return Promise.resolve(makeCreatedArtifact(DocumentType.Feature));
        }),
        aggregate: vi.fn().mockResolvedValue({ _max: { sortOrder: null } }),
      },
      documentVersion: { create: vi.fn().mockResolvedValue(undefined) },
      artifactLink: { create: vi.fn().mockResolvedValue(undefined) },
    };

    const result = await createDocumentRecord(
      tx as never,
      ORGANIZATION_ID,
      USER_ID,
      makeIssueInput()
    );

    expect(capturedCreateArgs?.data.subtype).toBe(DocumentType.Feature);
    expect(mockGenerateArtifactSlug).toHaveBeenCalledWith(
      ORGANIZATION_ID,
      DocumentType.Feature
    );
    expect(result?.type).toBe(DocumentType.Feature);
  });
});

describe("documentService.findAll normalizes the ISSUE alias (ISS-4397)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([DocumentTypeAlias.Issue, DocumentType.Feature])(
    "queries both stored issue spellings when filtering type=%s",
    async (type) => {
      await documentService.findAll({ organizationId: ORGANIZATION_ID, type });

      expect(compiledPredicateValues()).toEqual(
        expect.arrayContaining([DocumentType.Feature, DocumentTypeAlias.Issue])
      );
    }
  );

  it("does not widen a PRD filter to the issue spellings", async () => {
    await documentService.findAll({
      organizationId: ORGANIZATION_ID,
      type: DocumentType.Prd,
    });

    expect(compiledPredicateValues()).not.toContain(DocumentTypeAlias.Issue);
  });
});

describe("documentService.findAll bounds the result page only when asked (FEA-4373)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    [
      "stays unbounded when no limit is supplied",
      {},
      { take: undefined, skip: 0 },
    ],
    [
      "clamps a limit above the ceiling down to DOCUMENT_LIST_MAX_LIMIT",
      { limit: 10_000 },
      { take: DOCUMENT_LIST_MAX_LIMIT, skip: 0 },
    ],
    ["floors a non-positive limit to 1", { limit: 0 }, { take: 1, skip: 0 }],
    [
      "passes a valid limit/offset straight through",
      { limit: 50, offset: 100 },
      { take: 50, skip: 100 },
    ],
    [
      "ignores an offset when no limit is supplied",
      { offset: 100 },
      { take: undefined, skip: 0 },
    ],
    [
      "applies the My Tasks page size when it is passed as an explicit limit",
      { limit: DOCUMENT_LIST_DEFAULT_LIMIT },
      { take: DOCUMENT_LIST_DEFAULT_LIMIT, skip: 0 },
    ],
  ])("%s", async (_label, bounds, window) => {
    await documentService.findAll({
      organizationId: ORGANIZATION_ID,
      ...bounds,
    });

    expect(mockReadDocumentListIds.mock.calls[0]?.[1]).toEqual(window);
  });
});

function compiledPredicateValues(): unknown[] {
  const compiled = mockReadDocumentListIds.mock.calls[0]?.[0] as
    | { whereSql: { values: unknown[] } }
    | undefined;
  return compiled?.whereSql.values ?? [];
}

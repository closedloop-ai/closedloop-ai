import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import {
  ArtifactGroupByMode,
  ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import {
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { Priority } from "@repo/api/src/types/common";
import {
  DOCUMENT_LIST_MAX_OFFSET,
  DOCUMENT_LIST_MAX_RECENCY_DAYS,
  DocumentListRecency,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { Result } from "@repo/api/src/types/result";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  documentsRouteMocks,
  documentsRouteModuleMocks,
  setDocumentsRouteAuthProvider,
} from "@/__tests__/support/documents/documents-route.test-mocks";
import {
  createMockRouteContext,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import type { AuthContext } from "@/lib/auth/with-auth";

vi.mock("@/lib/artifact-activity-capture", () =>
  documentsRouteModuleMocks.artifactActivityCapture()
);
vi.mock("@/app/documents/document-service", () =>
  documentsRouteModuleMocks.documentService()
);
vi.mock("@/app/documents/document-list-service", () =>
  documentsRouteModuleMocks.documentListService()
);
vi.mock("@/app/documents/source-linked-plan-service", () =>
  documentsRouteModuleMocks.sourceLinkedPlanService()
);
vi.mock("@/lib/auth/with-any-auth", () =>
  documentsRouteModuleMocks.withAnyAuth()
);
vi.mock("@/lib/identifier-utils", (importOriginal) =>
  documentsRouteModuleMocks.identifierUtils(importOriginal)
);

import { resolveProjectId } from "@/lib/identifier-utils";
import { GET } from "./route";

let mockAuthContext: AuthContext;
const ASSIGNEE_ID = "11111111-1111-4111-8111-111111111111";
const TAG_ONE = "22222222-2222-4222-8222-222222222221";
const TAG_TWO = "22222222-2222-4222-8222-222222222222";
const listRead = documentsRouteMocks.findArrayWithContinuation;

describe("GET /documents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthContext = createTestAuthContext();
    setDocumentsRouteAuthProvider(() => mockAuthContext);
    vi.mocked(resolveProjectId).mockImplementation(async (id: string) => id);
    listRead.mockResolvedValue(
      Result.ok({
        items: [],
        continuation: { total: 0, offset: 0, pageCount: 0, hasMore: false },
      })
    );
    documentsRouteMocks.findPageWithCustomFields.mockResolvedValue(
      Result.ok({ hasMore: false, items: [], limit: 25, offset: 0, total: 0 })
    );
  });

  it("keeps every subtype on the paged combined document read", async () => {
    const types = [
      DocumentType.Prd,
      DocumentType.ImplementationPlan,
      DocumentType.Doc,
    ];
    const query = types.map((type) => `types=${type}`).join("&");
    const response = await getDocuments(
      `http://localhost:3002/documents?${query}&limit=25&includeTotal=true`
    );
    expect(response.status).toBe(200);
    expect(documentsRouteMocks.findPageWithCustomFields).toHaveBeenCalledWith(
      expect.objectContaining({ types })
    );
  });

  it("passes the org-level project-less DOC filter through to the service (FEA-4140)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?type=DOC&unassignedProject=true"
    );

    expect(response.status).toBe(200);
    expect(resolveProjectId).not.toHaveBeenCalled();
    expect(listRead).toHaveBeenCalledWith({
      organizationId: mockAuthContext.user.organizationId,
      projectId: undefined,
      type: DocumentType.Doc,
      unassignedProject: true,
      viewerUserId: mockAuthContext.user.id,
    });
  });

  it("rejects an unsupported unassignedProject value with 400 (FEA-4140)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?unassignedProject=1"
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("forwards every occurrence of the priority facet, not the last (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?priority=${Priority.High}&priority=${Priority.Low}&priority=${PRIORITY_UNSET_VALUE}`
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({
        priority: [Priority.High, Priority.Low, PRIORITY_UNSET_VALUE],
      })
    );
  });

  it("forwards every occurrence of the tag facet (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?tagIds=${TAG_ONE}&tagIds=${TAG_TWO}`
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({ tagIds: [TAG_ONE, TAG_TWO] })
    );
  });

  it("resolves favoritesOnly against the authenticated caller (ISS-12756)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?favoritesOnly=true"
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({
        favoritesOnly: true,
        viewerUserId: mockAuthContext.user.id,
      })
    );
  });

  it("forwards hideCompletedItems to the service (ISS-12756)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?hideCompletedItems=true"
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({ hideCompletedItems: true })
    );
  });

  it("turns the three date parts into ONE window and sends no part through (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?dateField=${ArtifactDateField.UpdatedAt}&dateFrom=2026-03-10T00:00:00.000Z&dateTo=2026-03-20T00:00:00.000Z`
    );

    expect(response.status).toBe(200);
    const options = listRead.mock.calls[0]?.[0];
    expect(options).toMatchObject({
      dateWindow: {
        field: ArtifactDateField.UpdatedAt,
        from: new Date("2026-03-10T00:00:00.000Z"),
        to: new Date("2026-03-20T00:00:00.000Z"),
      },
    });
    for (const part of ["dateField", "dateFrom", "dateTo"]) {
      expect(options).not.toHaveProperty(part);
    }
  });

  it("rejects a partial date window rather than honouring one end (ISS-12756)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?dateFrom=2026-03-10T00:00:00.000Z"
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("rejects an inverted date window (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?dateField=${ArtifactDateField.CreatedAt}&dateFrom=2026-03-20T00:00:00.000Z&dateTo=2026-03-10T00:00:00.000Z`
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("rejects a date bound with no timezone, which names no instant (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?dateField=${ArtifactDateField.CreatedAt}&dateFrom=2026-03-10T00:00:00&dateTo=2026-03-20T00:00:00`
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("turns sortBy/sortDir into ONE resolved sort and sends neither key (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?limit=25&sortBy=${AssignedTreeSortKey.Title}&sortDir=${AssignedTreeSortDirection.Desc}`
    );

    expect(response.status).toBe(200);
    const options = listRead.mock.calls[0]?.[0];
    expect(options).toMatchObject({
      sort: {
        direction: AssignedTreeSortDirection.Desc,
        key: AssignedTreeSortKey.Title,
      },
    });
    for (const part of ["sortBy", "sortDir"]) {
      expect(options).not.toHaveProperty(part);
    }
  });

  it("defaults the direction to ascending, as the board's own state does (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?limit=25&sortBy=${AssignedTreeSortKey.Slug}`
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({
        sort: {
          direction: AssignedTreeSortDirection.Asc,
          key: AssignedTreeSortKey.Slug,
        },
      })
    );
  });

  it("rejects sortBy without limit, which would sort nothing a caller can see (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?sortBy=${AssignedTreeSortKey.Title}`
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("rejects sortDir without sortBy (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?limit=25&sortDir=${AssignedTreeSortDirection.Desc}`
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("orders by status and priority, the two columns it first refused (ISS-12756)", async () => {
    for (const column of [
      AssignedTreeSortKey.Status,
      AssignedTreeSortKey.Priority,
    ]) {
      const response = await getDocuments(
        `http://localhost:3002/documents?limit=25&sortBy=${column}`
      );

      expect(response.status).toBe(200);
    }
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({
        sort: {
          direction: AssignedTreeSortDirection.Asc,
          key: AssignedTreeSortKey.Priority,
        },
      })
    );
  });

  it("resolves NO section ordering for an UNGROUPED status sort (ISS-13971)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?limit=25&sortBy=${AssignedTreeSortKey.Status}`
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({ sectionOrdering: undefined })
    );
  });

  it("resolves NO ordering for a column that does not read one (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?limit=25&sortBy=${AssignedTreeSortKey.Title}`
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({ sectionOrdering: undefined })
    );
  });

  it("still rejects stackRank, which the board applies no sort for (ISS-12756)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?limit=25&sortBy=stackRank"
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("refuses a column sort and a custom-field sort together (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?limit=25&sortBy=${AssignedTreeSortKey.Title}&customFieldSortId=33333333-3333-4333-8333-333333333331`
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("refuses a grouped read with a custom-field sort, which the section order would overwrite (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?limit=25&includeTotal=true&groupBy=${ArtifactGroupByMode.Status}&customFieldSortId=33333333-3333-4333-8333-333333333331`
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
    expect(documentsRouteMocks.findPageWithCustomFields).not.toHaveBeenCalled();
  });

  it("resolves the grouping and the section ordering for a grouped read (ISS-12756)", async () => {
    documentsRouteMocks.findPageWithCustomFields.mockResolvedValue(
      Result.ok({
        hasMore: false,
        items: [],
        limit: 25,
        offset: 0,
        total: 0,
      })
    );

    const response = await getDocuments(
      `http://localhost:3002/documents?limit=25&includeTotal=true&groupBy=${ArtifactGroupByMode.Status}&pageIndex=2`
    );

    expect(response.status).toBe(200);
    expect(documentsRouteMocks.findPageWithCustomFields).toHaveBeenCalledWith(
      expect.objectContaining({
        groupBy: ArtifactGroupByMode.Status,
        pageIndex: 2,
        sectionOrdering: ArtifactSectionOrdering.Retained,
      })
    );
  });

  it("treats groupBy=none as no grouping and resolves no ordering (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?groupBy=${ArtifactGroupByMode.None}`
    );

    expect(response.status).toBe(200);
    const options = listRead.mock.calls[0]?.[0];
    expect(options).not.toHaveProperty("groupBy");
    expect(options).toMatchObject({ sectionOrdering: undefined });
  });

  it("rejects a grouped read without includeTotal, which has nowhere to put sections (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?limit=25&groupBy=${ArtifactGroupByMode.Status}`
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("rejects a grouped read without limit, the page size sections pack into (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?includeTotal=true&groupBy=${ArtifactGroupByMode.Status}`
    );

    expect(response.status).toBe(400);
  });

  it("refuses offset on a grouped read rather than reinterpreting it (ISS-12756)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?limit=25&includeTotal=true&groupBy=${ArtifactGroupByMode.Status}&offset=50`
    );

    expect(response.status).toBe(400);
  });

  it("refuses pageIndex on an UNGROUPED read (ISS-12756)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?limit=25&includeTotal=true&pageIndex=2"
    );

    expect(response.status).toBe(400);
  });

  it("rejects a priority value outside the facet vocabulary with 400 (ISS-12756)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?priority=CRITICAL"
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("rejects a blank priority occurrence rather than widening to everything (ISS-12756)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?priority="
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("rejects a non-uuid tag id with 400 (ISS-12756)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?tagIds=not-a-uuid"
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("forwards the bounded limit/offset page params to the service (FEA-4373)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?assigneeId=11111111-1111-4111-8111-111111111111&limit=200&offset=50"
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: mockAuthContext.user.organizationId,
        limit: 200,
        offset: 50,
      })
    );
  });

  it("rejects a limit above the hard ceiling with 400 (FEA-4373)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?limit=100000"
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("rejects offset without limit with 400 (FEA-4373)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?offset=100"
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("forwards a repeated status set to the service as an array (ISS-6778)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?status=${IssueStatus.Todo}&status=${IssueStatus.InProgress}`
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({
        status: [IssueStatus.Todo, IssueStatus.InProgress],
      })
    );
  });

  it("rejects a comma-joined status set with 400 (ISS-6778)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?status=${IssueStatus.Todo},${IssueStatus.InProgress}`
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("rejects a blank status occurrence with 400 rather than ignoring it (ISS-6778)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?status="
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("omits status entirely from the service options when it is not requested (ISS-6778)", async () => {
    const response = await getDocuments("http://localhost:3002/documents");

    expect(response.status).toBe(200);
    expect(listRead.mock.calls[0]?.[0]).not.toHaveProperty("status");
  });

  it("parses EVERY repeated status value rather than keeping only the last (ISS-6778)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?status=${IssueStatus.Todo}&status=${IssueStatus.Done}`
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({
        status: [IssueStatus.Todo, IssueStatus.Done],
      })
    );
  });

  it("rejects an unknown status with 400 rather than returning the whole list (ISS-6778)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?status=NOT_A_STATUS"
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("rejects unsupported query params instead of silently dropping them (ISS-4505)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?unknownFilter=value"
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("returns the bare array (unchanged default contract) when includeTotal is absent (ISS-4576)", async () => {
    const response = await getDocuments("http://localhost:3002/documents");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(Array.isArray(body.data)).toBe(true);
    expect(documentsRouteMocks.findPageWithCustomFields).not.toHaveBeenCalled();
  });

  it("returns the paged envelope with a real total when includeTotal=true (ISS-4576)", async () => {
    documentsRouteMocks.findPageWithCustomFields.mockResolvedValue(
      Result.ok({
        items: [],
        total: 1204,
        limit: 50,
        offset: 0,
        hasMore: true,
      })
    );

    const response = await getDocuments(
      "http://localhost:3002/documents?assigneeId=11111111-1111-4111-8111-111111111111&limit=50&offset=0&includeTotal=true"
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data).toMatchObject({ total: 1204, hasMore: true });
    expect(listRead).not.toHaveBeenCalled();
    expect(documentsRouteMocks.findPageWithCustomFields).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: mockAuthContext.user.organizationId,
        assigneeId: "11111111-1111-4111-8111-111111111111",
        limit: 50,
        offset: 0,
      })
    );
  });

  it("serves a paged read past DOCUMENT_LIST_MAX_OFFSET instead of 400ing it (ISS-11161)", async () => {
    const offset = DOCUMENT_LIST_MAX_OFFSET + 50;
    documentsRouteMocks.findPageWithCustomFields.mockResolvedValue(
      Result.ok({
        items: [],
        total: offset + 500,
        limit: 100,
        offset,
        hasMore: true,
      })
    );

    const response = await getDocuments(
      `http://localhost:3002/documents?limit=100&offset=${offset}&includeTotal=true`
    );

    expect(response.status).toBe(200);
    expect(listRead).not.toHaveBeenCalled();
    expect(documentsRouteMocks.findPageWithCustomFields).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 100, offset })
    );
  });

  it("does not forward includeTotal into the service filter set (ISS-4576)", async () => {
    documentsRouteMocks.findPageWithCustomFields.mockResolvedValue(
      Result.ok({
        items: [],
        total: 0,
        limit: 50,
        offset: 0,
        hasMore: false,
      })
    );

    await getDocuments(
      "http://localhost:3002/documents?limit=50&includeTotal=true"
    );

    expect(documentsRouteMocks.findPageWithCustomFields).toHaveBeenCalledWith(
      expect.not.objectContaining({ includeTotal: expect.anything() })
    );
  });

  it("rejects an unsupported includeTotal value with 400 rather than defaulting it (ISS-4576)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?includeTotal=1"
    );

    expect(response.status).toBe(400);
    expect(documentsRouteMocks.findPageWithCustomFields).not.toHaveBeenCalled();
    expect(listRead).not.toHaveBeenCalled();
  });

  it("rejects includeTotal=true without a limit with 400 rather than materializing the full set (ISS-4576, davetho)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?assigneeId=11111111-1111-4111-8111-111111111111&includeTotal=true"
    );

    expect(response.status).toBe(400);
    expect(documentsRouteMocks.findPageWithCustomFields).not.toHaveBeenCalled();
    expect(listRead).not.toHaveBeenCalled();
  });

  it("keeps the bare-array contract for an explicit includeTotal=false (ISS-4576)", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?includeTotal=false"
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(Array.isArray(body.data)).toBe(true);
    expect(documentsRouteMocks.findPageWithCustomFields).not.toHaveBeenCalled();
  });

  it("forwards the creator scope to the service", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?createdById=${ASSIGNEE_ID}&limit=50`
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({ createdById: ASSIGNEE_ID })
    );
  });

  it("rejects a creator scope that is not a user id with 400", async () => {
    const response = await getDocuments(
      "http://localhost:3002/documents?createdById=me&limit=50"
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("forwards an explicit recency window to the service (FEA-1626)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?assigneeId=${ASSIGNEE_ID}&limit=50&recencyDays=30`
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({ recencyDays: 30 })
    );
  });

  it("forwards the all-history opt-out as the sentinel, not as a number (FEA-1626)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?assigneeId=${ASSIGNEE_ID}&limit=50&recencyDays=all`
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({ recencyDays: DocumentListRecency.All })
    );
  });

  it("forwards the archived-project opt-in as a boolean (FEA-1626)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?assigneeId=${ASSIGNEE_ID}&limit=50&includeArchivedProjects=true`
    );

    expect(response.status).toBe(200);
    expect(listRead).toHaveBeenCalledWith(
      expect.objectContaining({ includeArchivedProjects: true })
    );
  });

  it("rejects an out-of-range recency window with 400 rather than clamping it silently (FEA-1626)", async () => {
    const tooSmall = await getDocuments(
      `http://localhost:3002/documents?assigneeId=${ASSIGNEE_ID}&limit=50&recencyDays=0`
    );
    expect(tooSmall.status).toBe(400);

    const tooLarge = await getDocuments(
      `http://localhost:3002/documents?assigneeId=${ASSIGNEE_ID}&limit=50&recencyDays=${DOCUMENT_LIST_MAX_RECENCY_DAYS + 1}`
    );
    expect(tooLarge.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("rejects a non-numeric recency window other than the all sentinel with 400 (FEA-1626)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?assigneeId=${ASSIGNEE_ID}&limit=50&recencyDays=recent`
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });

  it("rejects an unsupported date filter the route cannot honor rather than dropping it (FEA-1626)", async () => {
    const response = await getDocuments(
      `http://localhost:3002/documents?assigneeId=${ASSIGNEE_ID}&limit=50&updatedBefore=2026-01-01`
    );

    expect(response.status).toBe(400);
    expect(listRead).not.toHaveBeenCalled();
  });
});

function getDocuments(url: string) {
  return GET(
    new NextRequest(url, { method: "GET" }),
    createMockRouteContext({})
  );
}

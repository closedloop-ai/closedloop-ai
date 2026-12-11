import type { ApiKeyScope } from "@repo/api/src/types/api-key";
import {
  ArtifactFieldEditField,
  ArtifactFieldEditOutcome,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import { ArtifactPriorityMutationErrorCode } from "@repo/api/src/types/artifact-priority-mutation";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import { AuditActorType } from "@repo/api/src/types/audit";
import { Priority } from "@repo/api/src/types/common";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { DocumentStatusMutationErrorCode } from "@repo/api/src/types/document-status-mutation";
import { NUL_CHARACTER as NUL } from "@repo/api/src/types/postgres-text";
import { Result, Status } from "@repo/api/src/types/result";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MOCK_TRANSACTION_CLIENT } from "@/__tests__/utils/mock-with-db";
import type { AuthContext } from "@/lib/auth/with-auth";
import { resolveProjectId } from "@/lib/identifier-utils";
import { createTestAuthContext } from "../../../__tests__/utils/auth-helpers";

let mockAuthContext: AuthContext;

const mockGetByVersion = vi.hoisted(() => vi.fn());
const mockGetLatestVersion = vi.hoisted(() => vi.fn());
const mockFindById = vi.hoisted(() => vi.fn());
const mockUpdateDocument = vi.hoisted(() => vi.fn());
const mockWithDocumentStatusMutation = vi.hoisted(() => vi.fn());
const mockCaptureArtifactUpdate = vi.hoisted(() => vi.fn());
const mockCaptureFieldEditAnalytics = vi.hoisted(() => vi.fn());
const mockMergeCustomFieldsIntoResponse = vi.hoisted(() => vi.fn());
const mockRecordOperationReceipt = vi.hoisted(() => vi.fn());
const mockResolveBlocks = vi.hoisted(() => vi.fn());
const mockIndexDocumentProjection = vi.hoisted(() => vi.fn());

vi.mock("@/app/documents/document-frozen-template-service", () => ({
  documentFrozenTemplateService: {
    isFrozenTemplateTarget: vi.fn(() => Promise.resolve(false)),
  },
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: (await import("@/__tests__/utils/mock-with-db")).mockWithDb(),
}));

vi.mock("@/lib/operation-receipts/operation-receipt-writer", () => ({
  recordOperationReceipt: mockRecordOperationReceipt,
  recordRejectedOperationReceipt: vi.fn(),
}));

vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => true),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth: (
    handler: (...args: unknown[]) => Promise<Response>,
    _options?: { requiredScopes?: ApiKeyScope[] }
  ) => {
    return (request: NextRequest, ctx: { params: Promise<unknown> }) =>
      handler(mockAuthContext, request, ctx.params);
  },
}));

vi.mock("@/lib/identifier-utils", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveDocumentId: vi.fn(async (id: string) => id),
    resolveProjectId: vi.fn(async (id: string) => id),
  };
});

vi.mock("@/app/documents/document-service", () => ({
  documentService: { delete: vi.fn(), findById: mockFindById },
  indexDocumentProjection: mockIndexDocumentProjection,
}));

vi.mock("@/app/documents/document-status-mutation-capability", () => ({
  documentStatusMutationPermissionsForAuth: () => ({
    single: true,
    bulk: true,
  }),
  withDocumentStatusMutation: (...args: unknown[]) =>
    mockWithDocumentStatusMutation(...args),
}));

vi.mock("@/app/documents/document-status-mutation-service", () => ({
  documentStatusMutationService: { updateDocument: mockUpdateDocument },
}));

vi.mock("@/app/documents/document-version-service", () => ({
  documentVersionService: {
    getByVersion: mockGetByVersion,
    getLatest: mockGetLatestVersion,
  },
}));

vi.mock("@/app/documents/blocked-dependent-unblock-service", () => ({
  blockedDependentUnblockService: {
    resolveBlocksForChangedArtifacts: (...args: unknown[]) =>
      mockResolveBlocks(...args),
  },
}));

vi.mock("@/lib/artifact-activity-capture", () => ({
  captureArtifactUpdate: mockCaptureArtifactUpdate,
}));

vi.mock("@/lib/artifact-field-edit-analytics", () => ({
  captureArtifactFieldEditAnalytics: mockCaptureFieldEditAnalytics,
}));

vi.mock("@/app/audit/audit-emit-service", () => ({
  dispatchAuditEvent: vi.fn(),
  dispatchAuditEvents: vi.fn(),
  userAuditActor: (userId: string) => ({
    actorType: AuditActorType.User,
    actorId: userId,
  }),
}));

vi.mock("@/app/integrations/github/issue-sync/issue-mutation-service", () => ({
  githubIssueMutationService: { enqueue: vi.fn(async () => undefined) },
}));

vi.mock(
  "@/app/integrations/github/issue-sync/native-project-membership-service",
  () => ({
    githubNativeProjectMembershipService: {
      enqueue: vi.fn(async () => undefined),
    },
  })
);

vi.mock("@/app/integrations/github/issue-sync/schedule", () => ({
  scheduleGitHubIssueSync: vi.fn(),
}));

vi.mock("../../custom-fields/route-helpers", () => ({
  customFieldWriteErrorResponse: vi.fn(() => null),
  customFieldsPreflightResponse: vi.fn(() => Promise.resolve(null)),
  mergeCustomFieldsIntoResponse: (...args: unknown[]) =>
    mockMergeCustomFieldsIntoResponse(...args),
}));

import { GET, PUT } from "./route";

const STATUS_MUTATION_CAPABILITY = {
  allowedStatuses: [IssueStatus.Todo, IssueStatus.InReview],
  expectedStatusField: "expectedStatus",
  expectedStatusByIdField: "expectedStatusById",
};

const EXISTING = {
  id: "a1",
  status: "DRAFT",
  assigneeId: null,
  approverId: null,
  priority: "MEDIUM",
  title: "Doc",
  dueDate: null,
  projectId: "p1",
  slug: "doc-1",
  latestVersion: 1,
  type: "FEATURE",
};

const UPDATED = { ...EXISTING, status: "IN_REVIEW" };
const RECEIPT = {
  operationId: "clop_01a14224-9b59-77ba-b518-16aaa9880991",
  outcome: OperationReceiptOutcome.Committed,
};
const VERSION = {
  id: "version-1",
  documentId: "a1",
  version: 1,
  content: "version content",
  createdById: null,
  createdAt: new Date("2026-09-10T12:00:00Z"),
};

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function putReq(body: unknown) {
  return new NextRequest("http://localhost/documents/a1", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function getReq(path = "http://localhost/documents/a1") {
  return new NextRequest(path);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAuthContext = createTestAuthContext();
  mockFindById.mockResolvedValue(EXISTING);
  mockGetLatestVersion.mockResolvedValue(VERSION);
  mockGetByVersion.mockResolvedValue(VERSION);
  mockMergeCustomFieldsIntoResponse.mockImplementation(async (doc) => doc);
  mockWithDocumentStatusMutation.mockImplementation((document: object) => ({
    ...document,
    statusMutation: STATUS_MUTATION_CAPABILITY,
  }));
  mockResolveBlocks.mockResolvedValue({ resolvedIds: [], unblockedIds: [] });
  mockUpdateDocument.mockResolvedValue(
    Result.ok({ document: UPDATED, previous: EXISTING, written: true })
  );
  mockRecordOperationReceipt.mockImplementation(
    ({ request }: { request: unknown }) =>
      Promise.resolve(request ? RECEIPT : null)
  );
});

describe("GET /documents/[id] status mutation metadata", () => {
  it("returns statusMutation metadata after custom-field merging", async () => {
    const res = await GET(getReq(), ctx("a1"));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.statusMutation).toEqual(STATUS_MUTATION_CAPABILITY);
    expect(mockMergeCustomFieldsIntoResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        latestVersionContent: VERSION.content,
        statusMutation: STATUS_MUTATION_CAPABILITY,
        version: VERSION,
      }),
      expect.any(String),
      mockAuthContext.user.organizationId
    );
  });
});

describe("PUT /documents/[id] activity capture (ISS-9489 AC-3)", () => {
  it("captures the update with before/after snapshots", async () => {
    const res = await PUT(putReq({ status: "IN_REVIEW" }), ctx("a1"));
    expect(res.status).toBe(200);
    expect(mockCaptureArtifactUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        artifactId: "a1",
        before: expect.objectContaining({ status: "DRAFT" }),
        after: expect.objectContaining({ status: "IN_REVIEW" }),
        actor: { userId: mockAuthContext.user.id, authMethod: "session" },
      })
    );
  });

  it("refuses the write when the capture cannot record its receipt", async () => {
    mockCaptureArtifactUpdate.mockRejectedValueOnce(
      new Error("activity store down")
    );

    const res = await PUT(putReq({ status: "IN_REVIEW" }), ctx("a1"));

    expect(res.status).toBe(500);
  });

  it("indexes the search projection only after the receipt has committed", async () => {
    const order: string[] = [];
    mockCaptureArtifactUpdate.mockImplementationOnce(() => {
      order.push("receipt");
      return Promise.resolve();
    });
    mockIndexDocumentProjection.mockImplementationOnce(() => {
      order.push("projection");
    });

    const res = await PUT(putReq({ status: "IN_REVIEW" }), ctx("a1"));

    expect(res.status).toBe(200);
    expect(order).toEqual(["receipt", "projection"]);
    expect(mockIndexDocumentProjection).toHaveBeenCalledWith(
      UPDATED,
      undefined
    );
  });

  it("indexes nothing for a guarded retry that wrote nothing", async () => {
    mockUpdateDocument.mockResolvedValueOnce(
      Result.ok({ document: UPDATED, previous: UPDATED, written: false })
    );

    const res = await PUT(putReq({ status: "IN_REVIEW" }), ctx("a1"));

    expect(res.status).toBe(200);
    expect(mockIndexDocumentProjection).not.toHaveBeenCalled();
  });

  it("indexes nothing when the receipt refuses the write", async () => {
    mockCaptureArtifactUpdate.mockRejectedValueOnce(
      new Error("activity store down")
    );

    const res = await PUT(putReq({ status: "IN_REVIEW" }), ctx("a1"));

    expect(res.status).toBe(500);
    expect(mockIndexDocumentProjection).not.toHaveBeenCalled();
  });

  it("forwards the claimed detail surface onto the analytics event", async () => {
    const res = await PUT(
      putReq({
        status: "IN_REVIEW",
        surface: ArtifactStatusEditSurface.Detail,
      }),
      ctx("a1")
    );

    expect(res.status).toBe(200);
    expect(mockCaptureFieldEditAnalytics).toHaveBeenCalledTimes(1);
    expect(mockCaptureFieldEditAnalytics.mock.calls[0][0]).toMatchObject({
      field: ArtifactFieldEditField.Status,
      result: ArtifactFieldEditOutcome.Committed,
      provenance: { surface: ArtifactStatusEditSurface.Detail },
      before: "DRAFT",
      after: "IN_REVIEW",
      artifactCount: 1,
    });
  });

  it("PRESERVES OMISSION: no surface yields an unattributed analytics event", async () => {
    const res = await PUT(putReq({ status: "IN_REVIEW" }), ctx("a1"));

    expect(res.status).toBe(200);
    expect(mockCaptureFieldEditAnalytics).toHaveBeenCalledWith({
      organizationId: mockAuthContext.user.organizationId,
      userId: mockAuthContext.user.id,
      field: ArtifactFieldEditField.Status,
      result: ArtifactFieldEditOutcome.Committed,
      artifactCount: 1,
      before: "DRAFT",
      after: "IN_REVIEW",
    });
  });

  it.each([
    ArtifactStatusEditSurface.Detail,
    ArtifactStatusEditSurface.InlineCell,
    ArtifactStatusEditSurface.Board,
  ])(
    "emits the shared committed receipt for the %s surface",
    async (surface) => {
      const res = await PUT(
        putReq({ status: "IN_REVIEW", surface }),
        ctx("a1")
      );

      expect(res.status).toBe(200);
      expect(mockCaptureFieldEditAnalytics).toHaveBeenCalledWith({
        organizationId: mockAuthContext.user.organizationId,
        userId: mockAuthContext.user.id,
        field: ArtifactFieldEditField.Status,
        result: ArtifactFieldEditOutcome.Committed,
        artifactCount: 1,
        before: "DRAFT",
        after: "IN_REVIEW",
        provenance: {
          surface,
          ...(surface === ArtifactStatusEditSurface.Board
            ? { commitGroupId: expect.any(String) }
            : {}),
        },
      });
    }
  );

  it("classifies a guarded same-value retry as no_change without another activity row", async () => {
    mockUpdateDocument.mockResolvedValueOnce(
      Result.ok({ document: UPDATED, previous: UPDATED, written: false })
    );

    const res = await PUT(
      putReq({
        status: "IN_REVIEW",
        surface: ArtifactStatusEditSurface.Detail,
      }),
      ctx("a1")
    );

    expect(res.status).toBe(200);
    expect(mockCaptureFieldEditAnalytics).toHaveBeenCalledWith(
      expect.objectContaining({
        field: ArtifactFieldEditField.Status,
        result: ArtifactFieldEditOutcome.NoChange,
        artifactCount: 1,
      })
    );
    expect(mockIndexDocumentProjection).not.toHaveBeenCalled();
  });

  it("commits an unknown-client surface while omitting fabricated provenance", async () => {
    const res = await PUT(
      putReq({ status: "IN_REVIEW", surface: "command_palette" }),
      ctx("a1")
    );

    expect(res.status).toBe(200);
    const input = mockCaptureFieldEditAnalytics.mock.calls[0][0];
    expect(input).toMatchObject({
      field: ArtifactFieldEditField.Status,
      result: ArtifactFieldEditOutcome.Committed,
    });
    expect(input).not.toHaveProperty("surface");
  });

  it("keeps API-key provenance omitted even when the body names a surface", async () => {
    mockAuthContext = createTestAuthContext({ authMethod: "api_key" });

    const res = await PUT(
      putReq({
        status: "IN_REVIEW",
        surface: ArtifactStatusEditSurface.Detail,
      }),
      ctx("a1")
    );

    expect(res.status).toBe(200);
    expect(mockCaptureFieldEditAnalytics).toHaveBeenCalledTimes(1);
    expect(mockCaptureFieldEditAnalytics.mock.calls[0][0]).not.toHaveProperty(
      "surface"
    );
  });

  it("wires title edits through the shared classifier without changing the activity call", async () => {
    mockUpdateDocument.mockResolvedValueOnce(
      Result.ok({
        document: { ...EXISTING, title: "Renamed" },
        previous: EXISTING,
        written: true,
      })
    );

    const res = await PUT(
      putReq({
        title: "Renamed",
        surface: ArtifactStatusEditSurface.Detail,
      }),
      ctx("a1")
    );

    expect(res.status).toBe(200);
    expect(mockCaptureFieldEditAnalytics).toHaveBeenCalledWith(
      expect.objectContaining({
        field: ArtifactFieldEditField.Title,
        before: "Doc",
        after: "Renamed",
        result: ArtifactFieldEditOutcome.Committed,
      })
    );
    expect(mockCaptureArtifactUpdate).toHaveBeenCalledTimes(1);
  });
});

describe("PUT /documents/[id] status mutation errors", () => {
  it("returns 400 (not 500) for a DocumentStatus value on a FEATURE", async () => {
    mockUpdateDocument.mockResolvedValue(
      Result.err({
        status: Status.BadRequest,
        code: DocumentStatusMutationErrorCode.InvalidStatusForSubtype,
        message:
          'Status "DRAFT" is not valid for one or more selected documents',
        details: {
          invalidStatuses: [
            {
              documentId: "a1",
              currentStatus: IssueStatus.InProgress,
              targetStatus: DocumentStatus.Draft,
              subtype: DocumentType.Feature,
              allowedStatuses: [IssueStatus.Todo],
            },
          ],
        },
      })
    );

    const res = await PUT(putReq({ status: DocumentStatus.Draft }), ctx("a1"));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json).toMatchObject({
      success: false,
      code: DocumentStatusMutationErrorCode.InvalidStatusForSubtype,
    });
    expect(mockCaptureFieldEditAnalytics).toHaveBeenCalledWith(
      expect.objectContaining({
        field: ArtifactFieldEditField.Status,
        result: ArtifactFieldEditOutcome.ValidationFailed,
        artifactCount: 1,
      })
    );
  });

  it("returns 400 for an IssueStatus value on a non-FEATURE document (converse direction)", async () => {
    mockFindById.mockResolvedValue({ ...EXISTING, type: DocumentType.Prd });
    mockUpdateDocument.mockResolvedValue(
      Result.err({
        status: Status.BadRequest,
        code: DocumentStatusMutationErrorCode.InvalidStatusForSubtype,
        message:
          'Status "TODO" is not valid for one or more selected documents',
        details: {
          invalidStatuses: [
            {
              documentId: "a1",
              currentStatus: DocumentStatus.Draft,
              targetStatus: IssueStatus.Todo,
              subtype: DocumentType.Prd,
              allowedStatuses: [DocumentStatus.InReview],
            },
          ],
        },
      })
    );

    const res = await PUT(putReq({ status: IssueStatus.Todo }), ctx("a1"));

    expect(res.status).toBe(400);
    expect(mockUpdateDocument).toHaveBeenCalledTimes(1);
  });

  it("allows an in-vocabulary status through to the service (positive control)", async () => {
    mockUpdateDocument.mockResolvedValue(
      Result.ok({
        document: { ...EXISTING, status: IssueStatus.Todo },
        previous: EXISTING,
      })
    );
    const res = await PUT(putReq({ status: IssueStatus.Todo }), ctx("a1"));

    expect(res.status).toBe(200);
    expect(mockUpdateDocument).toHaveBeenCalledWith(
      "a1",
      mockAuthContext.user.organizationId,
      { status: IssueStatus.Todo },
      mockAuthContext.user.id
    );
  });

  it("forwards expectedStatus and maps stale writes to 409", async () => {
    mockUpdateDocument.mockResolvedValue(
      Result.err({
        status: Status.Conflict,
        code: DocumentStatusMutationErrorCode.StaleStatus,
        message: "One or more documents changed before the status update",
        details: {
          staleStatuses: [
            {
              documentId: "a1",
              currentStatus: IssueStatus.InReview,
              expectedStatus: IssueStatus.Todo,
            },
          ],
        },
      })
    );

    const res = await PUT(
      putReq({
        expectedStatus: IssueStatus.Todo,
        status: IssueStatus.Done,
      }),
      ctx("a1")
    );

    expect(mockUpdateDocument).toHaveBeenCalledWith(
      "a1",
      mockAuthContext.user.organizationId,
      {
        expectedStatus: IssueStatus.Todo,
        status: IssueStatus.Done,
      },
      mockAuthContext.user.id
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      success: false,
      code: DocumentStatusMutationErrorCode.StaleStatus,
    });
    expect(mockCaptureArtifactUpdate).not.toHaveBeenCalled();
    expect(mockCaptureFieldEditAnalytics).toHaveBeenCalledWith(
      expect.objectContaining({
        field: ArtifactFieldEditField.Status,
        result: ArtifactFieldEditOutcome.Conflict,
        artifactCount: 1,
      })
    );
  });
  it("forwards expectedPriority and maps a stale priority write to 409", async () => {
    mockUpdateDocument.mockResolvedValue(
      Result.err({
        status: Status.Conflict,
        code: ArtifactPriorityMutationErrorCode.StalePriority,
        message: "One or more documents changed before the priority update",
        details: {
          stalePriorities: [
            {
              documentId: "a1",
              currentPriority: Priority.Urgent,
              expectedPriority: Priority.Medium,
            },
          ],
        },
      })
    );

    const res = await PUT(
      putReq({
        expectedPriority: Priority.Medium,
        priority: Priority.High,
      }),
      ctx("a1")
    );

    expect(mockUpdateDocument).toHaveBeenCalledWith(
      "a1",
      mockAuthContext.user.organizationId,
      { expectedPriority: Priority.Medium, priority: Priority.High },
      mockAuthContext.user.id
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      success: false,
      code: ArtifactPriorityMutationErrorCode.StalePriority,
    });
    expect(mockCaptureArtifactUpdate).not.toHaveBeenCalled();
    expect(mockCaptureFieldEditAnalytics).toHaveBeenCalledWith(
      expect.objectContaining({
        field: ArtifactFieldEditField.Priority,
        result: ArtifactFieldEditOutcome.Conflict,
        artifactCount: 1,
      })
    );
  });

  it("does not emit a receipt or edit outcome for a not-found refusal", async () => {
    mockFindById.mockResolvedValueOnce(null);

    const res = await PUT(putReq({ status: IssueStatus.Done }), ctx("missing"));

    expect(res.status).toBe(404);
    expect(mockCaptureArtifactUpdate).not.toHaveBeenCalled();
    expect(mockCaptureFieldEditAnalytics).not.toHaveBeenCalled();
  });
});

describe("PUT /documents/[id] NUL in text fields", () => {
  it("strips a NUL from the title before the write", async () => {
    const res = await PUT(putReq({ title: `a${NUL}b` }), ctx("a1"));

    expect(res.status).toBe(200);
    expect(mockUpdateDocument).toHaveBeenCalledWith(
      "a1",
      mockAuthContext.user.organizationId,
      { title: "ab" },
      mockAuthContext.user.id
    );
  });

  it("forwards a title with no NUL byte for byte", async () => {
    const title = "Plan 🚀 — v2 ";

    const res = await PUT(putReq({ title }), ctx("a1"));

    expect(res.status).toBe(200);
    expect(mockUpdateDocument).toHaveBeenCalledWith(
      "a1",
      mockAuthContext.user.organizationId,
      { title },
      mockAuthContext.user.id
    );
  });

  it("answers 400 for an expectedStatus carrying a NUL, before the write", async () => {
    const res = await PUT(
      putReq({
        expectedStatus: `${IssueStatus.Todo}${NUL}`,
        status: IssueStatus.Done,
      }),
      ctx("a1")
    );

    expect(res.status).toBe(400);
    expect(mockUpdateDocument).not.toHaveBeenCalled();
  });

  it("answers 400 for an expectedTitle carrying a NUL, before the write", async () => {
    const res = await PUT(
      putReq({ title: "New", expectedTitle: `Doc${NUL}` }),
      ctx("a1")
    );

    expect(res.status).toBe(400);
    expect(mockUpdateDocument).not.toHaveBeenCalled();
  });
});

describe("PUT /documents/[id] operation receipts (ISS-12552)", () => {
  it("records the fields an API-key update moved, on the write's own transaction", async () => {
    mockAuthContext = createTestAuthContext({ authMethod: "api_key" });
    mockUpdateDocument.mockResolvedValue(
      Result.ok({
        document: { ...EXISTING, title: "Renamed" },
        previous: EXISTING,
        written: true,
      })
    );

    const res = await PUT(putReq({ title: "Renamed" }), ctx("a1"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockRecordOperationReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        tx: MOCK_TRANSACTION_CLIENT,
        write: {
          operationKind: OperationKind.UpdateFields,
          outcome: OperationReceiptOutcome.Committed,
          targetArtifactId: "a1",
          changedFields: ["title"],
        },
      })
    );
    expect(body.data.operationReceipt).toEqual(RECEIPT);
  });

  it("records a no-op when an API-key re-save changes nothing", async () => {
    mockAuthContext = createTestAuthContext({ authMethod: "api_key" });
    mockUpdateDocument.mockResolvedValue(
      Result.ok({ document: EXISTING, previous: EXISTING, written: true })
    );

    await PUT(putReq({ title: EXISTING.title }), ctx("a1"));

    expect(mockRecordOperationReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        write: expect.objectContaining({
          outcome: OperationReceiptOutcome.NoOp,
          changedFields: [],
        }),
      })
    );
  });

  it("gives a browser-session update no receipt", async () => {
    const res = await PUT(putReq({ status: "IN_REVIEW" }), ctx("a1"));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockRecordOperationReceipt).not.toHaveBeenCalled();
    expect(body.data.operationReceipt).toBeUndefined();
  });
});

describe("PUT /documents/[id] projectId clear (ISS-12858)", () => {
  it("clears the project when projectId is null", async () => {
    const res = await PUT(putReq({ projectId: null }), ctx("a1"));

    expect(res.status).toBe(200);
    expect(resolveProjectId).not.toHaveBeenCalled();
    expect(mockUpdateDocument).toHaveBeenCalledWith(
      "a1",
      mockAuthContext.user.organizationId,
      { projectId: null },
      mockAuthContext.user.id
    );
  });

  it("leaves projectId out of the write when the body omits it", async () => {
    const res = await PUT(putReq({ title: "Renamed" }), ctx("a1"));

    expect(res.status).toBe(200);
    const written = mockUpdateDocument.mock.calls[0]?.[2];
    expect(written).toEqual({ title: "Renamed" });
    expect(written).not.toHaveProperty("projectId");
  });
});

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  BATCH_ITEM_APPLIED_STATUS,
  BatchItemFailureCode,
  type BatchItemResult,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchPriorityArtifactKind } from "@repo/api/src/types/batch-priority-kind";
import { Priority } from "@repo/api/src/types/common";
import { ArtifactPriorityCommitResult } from "@repo/api/src/types/priority-contract";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { ArtifactType } from "@repo/database";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/with-auth";
import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "../utils/auth-helpers";

let mockAuthContext: AuthContext;

const mocks = vi.hoisted(() => ({
  captureBatchPriorityActivity: vi.fn(),
  batchUpdatePriorityPerItem: vi.fn(),
  emitBatchPrioritySideEffects: vi.fn(),
  emitBatchItemFieldEditRefusalAnalytics: vi.fn(),
  captureArtifactPriorityChangeAnalytics: vi.fn(),
  captureArtifactFieldEditAnalytics: vi.fn(),
  dispatchAuditEvents: vi.fn(),
  updateSearchPriority: vi.fn(),
  requiredScopes: [] as unknown[],
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: (await import("@/__tests__/utils/mock-with-db")).mockWithDb(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth: (
    handler: (...args: unknown[]) => Promise<Response>,
    options?: { requiredScopes?: unknown }
  ) => {
    mocks.requiredScopes.push(options?.requiredScopes);
    return (request: unknown, context?: { params: Promise<unknown> }) =>
      handler(mockAuthContext, request, context?.params);
  },
}));
vi.mock(
  "@/app/documents/artifact-bulk-priority-service",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    artifactBulkPriorityService: {
      batchUpdatePriorityPerItem: mocks.batchUpdatePriorityPerItem,
      batchUpdatePriorityPerItemRecorded: async (input: {
        artifactIds: string[];
        artifactType: unknown;
        priority: unknown;
        organizationId: string;
        expectedPriorityById?: unknown;
        recordWrite: (tx: unknown, written: unknown) => Promise<void>;
      }) => {
        const written = await mocks.batchUpdatePriorityPerItem(
          input.artifactIds,
          input.priority,
          input.organizationId,
          input.expectedPriorityById,
          input.artifactType
        );
        await input.recordWrite(
          (await import("@/__tests__/utils/mock-with-db"))
            .MOCK_TRANSACTION_CLIENT,
          written
        );
        return written;
      },
    },
  })
);
vi.mock("@/app/documents/batch-priority-side-effects", () => ({
  captureBatchPriorityActivity: (...args: unknown[]) =>
    mocks.captureBatchPriorityActivity(...args),
  emitBatchPrioritySideEffects: (...args: unknown[]) =>
    mocks.emitBatchPrioritySideEffects(...args),
}));
vi.mock(
  "@/app/documents/batch-field-edit-refusal-analytics",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    emitBatchItemFieldEditRefusalAnalytics:
      mocks.emitBatchItemFieldEditRefusalAnalytics,
  })
);

vi.mock("@/lib/artifact-priority-analytics", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  captureArtifactPriorityChangeAnalytics:
    mocks.captureArtifactPriorityChangeAnalytics,
}));
vi.mock("@/lib/artifact-field-edit-analytics", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  captureArtifactFieldEditAnalytics: mocks.captureArtifactFieldEditAnalytics,
}));
vi.mock("@/app/audit/audit-emit-service", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  dispatchAuditEvents: mocks.dispatchAuditEvents,
}));
vi.mock("@/app/search/search-index-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/app/search/search-index-service")>();
  return {
    ...actual,
    searchIndexService: {
      ...actual.searchIndexService,
      updatePriorityManyAfterCommit: mocks.updateSearchPriority,
    },
  };
});

import { POST } from "@/app/documents/batch-update-priority/v2/route";

const DOC_A = "11111111-1111-4111-8111-111111111111";
const DOC_B = "22222222-2222-4222-8222-222222222222";
const STALE_DOC = "99999999-9999-4999-8999-999999999999";
const ROW_A = "33333333-3333-4333-8333-333333333333";
const ROW_B = "44444444-4444-4444-8444-444444444444";
const V2_URL = "http://localhost:3002/documents/batch-update-priority/v2";

function priorityRequest(documentIds: string[], surface?: string) {
  return createMockRequest({
    url: "http://localhost:3002/documents/batch-update-priority/v2",
    method: "POST",
    body: {
      documentIds,
      priority: Priority.Urgent,
      ...(surface === undefined ? {} : { surface }),
    },
  });
}

function serviceReturns(
  results: BatchItemResult[],
  changedIds: string[] = [],
  beforePriorities: Map<string, Priority | null> = new Map()
) {
  mocks.batchUpdatePriorityPerItem.mockResolvedValue({
    resultsById: new Map(results.map((result) => [result.id, result] as const)),
    changedIds,
    beforePriorities,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAuthContext = createTestAuthContext();
  serviceReturns([batchItemApplied(DOC_A)]);
});

describe("POST /documents/batch-update-priority/v2 (ISS-9464)", () => {
  it("is registered demanding the write scope", () => {
    expect(mocks.requiredScopes).toHaveLength(1);
    expect(mocks.requiredScopes).toEqual([["write"]]);
  });

  it("returns a 400 envelope on an invalid body, before the service", async () => {
    const response = await POST(
      priorityRequest([]),
      createMockRouteContext({})
    );

    expect(response.status).toBe(400);
    expect(mocks.batchUpdatePriorityPerItem).not.toHaveBeenCalled();
    expect(mocks.emitBatchPrioritySideEffects).not.toHaveBeenCalled();
  });

  it("answers 200 with one result per distinct id in first-appearance order", async () => {
    serviceReturns([
      batchItemApplied(DOC_A),
      batchItemApplied(DOC_B),
      batchItemFailed(STALE_DOC, BatchItemFailureCode.StalePriority),
    ]);

    const response = await POST(
      priorityRequest([DOC_B, STALE_DOC, DOC_A, DOC_B]),
      createMockRouteContext({})
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.data.results).toEqual([
      { id: DOC_B, status: BATCH_ITEM_APPLIED_STATUS },
      batchItemFailed(STALE_DOC, BatchItemFailureCode.StalePriority),
      { id: DOC_A, status: BATCH_ITEM_APPLIED_STATUS },
    ]);
    expect(mocks.batchUpdatePriorityPerItem).toHaveBeenCalledWith(
      [DOC_B, STALE_DOC, DOC_A, DOC_B],
      Priority.Urgent,
      mockAuthContext.user.organizationId,
      undefined
    );
    expect(mocks.emitBatchItemFieldEditRefusalAnalytics).toHaveBeenCalledTimes(
      1
    );
    const analyticsInput =
      mocks.emitBatchItemFieldEditRefusalAnalytics.mock.calls[0][0];
    expect(Array.from(analyticsInput.results)).toEqual([
      batchItemApplied(DOC_A),
      batchItemApplied(DOC_B),
      batchItemFailed(STALE_DOC, BatchItemFailureCode.StalePriority),
    ]);
  });

  it("forwards the caller's expected priorities to the service", async () => {
    const expectedPriorityById = { [DOC_A]: Priority.Low };

    await POST(
      createMockRequest({
        url: "http://localhost:3002/documents/batch-update-priority/v2",
        method: "POST",
        body: {
          documentIds: [DOC_A],
          priority: Priority.Urgent,
          expectedPriorityById,
        },
      }),
      createMockRouteContext({})
    );

    expect(mocks.batchUpdatePriorityPerItem).toHaveBeenCalledWith(
      [DOC_A],
      Priority.Urgent,
      mockAuthContext.user.organizationId,
      expectedPriorityById
    );
  });

  it("emits side effects for the committed subset, never the requested ids", async () => {
    const beforePriorities = new Map<string, Priority | null>([
      [DOC_A, Priority.Medium],
    ]);
    serviceReturns(
      [
        batchItemApplied(DOC_A),
        batchItemFailed(STALE_DOC, BatchItemFailureCode.StalePriority),
      ],
      [DOC_A],
      beforePriorities
    );

    const response = await POST(
      priorityRequest([DOC_A, STALE_DOC], ArtifactStatusEditSurface.Bulk),
      createMockRouteContext({})
    );

    expect(mocks.emitBatchPrioritySideEffects).toHaveBeenCalledTimes(1);
    expect(mocks.emitBatchPrioritySideEffects).toHaveBeenCalledWith({
      user: mockAuthContext.user,
      authMethod: mockAuthContext.authMethod,
      priority: Priority.Urgent,
      surface: ArtifactStatusEditSurface.Bulk,
      changedIds: [DOC_A],
      beforePriorities,
      transactionId: expect.any(String),
      reportNoChange: false,
    });
    const emitted = mocks.emitBatchPrioritySideEffects.mock.calls[0][0];
    const json = await response.json();
    expect(json.data.transactionId).toBe(emitted.transactionId);
  });

  it("does not add no-change analytics when every item is refused", async () => {
    serviceReturns([
      batchItemFailed(STALE_DOC, BatchItemFailureCode.StalePriority),
    ]);

    await POST(priorityRequest([STALE_DOC]), createMockRouteContext({}));

    expect(mocks.emitBatchPrioritySideEffects).toHaveBeenCalledWith(
      expect.objectContaining({ reportNoChange: false })
    );
  });

  it("returns 500 when the service rejects, emitting nothing", async () => {
    mocks.batchUpdatePriorityPerItem.mockRejectedValue(
      new Error("connection reset")
    );

    const response = await POST(
      priorityRequest([DOC_A]),
      createMockRouteContext({})
    );

    expect(response.status).toBe(500);
    expect(mocks.emitBatchPrioritySideEffects).not.toHaveBeenCalled();
  });
});

describe("POST /documents/batch-update-priority/v2 with a kind (ISS-14342)", () => {
  beforeEach(async () => {
    const actual = await vi.importActual<
      typeof import("@/app/documents/batch-priority-side-effects")
    >("@/app/documents/batch-priority-side-effects");
    mocks.emitBatchPrioritySideEffects.mockImplementation(
      actual.emitBatchPrioritySideEffects
    );
  });

  afterEach(() => {
    mocks.emitBatchPrioritySideEffects.mockReset();
    mocks.updateSearchPriority.mockReset();
  });

  it.each([
    {
      kind: BatchPriorityArtifactKind.Session,
      artifactType: ArtifactType.SESSION,
      entityType: SearchEntityType.AgentSession,
    },
    {
      kind: BatchPriorityArtifactKind.Branch,
      artifactType: ArtifactType.BRANCH,
      entityType: SearchEntityType.Branch,
    },
  ])(
    "writes kind $kind through the service and emits one artifact_priority_changed for the two changed rows",
    async ({ kind, artifactType, entityType }) => {
      serviceReturns(
        [batchItemApplied(ROW_A), batchItemApplied(ROW_B)],
        [ROW_A, ROW_B],
        new Map<string, Priority | null>([
          [ROW_A, null],
          [ROW_B, Priority.Low],
        ])
      );

      const response = await POST(
        kindRequest({
          kind,
          documentIds: [ROW_A, ROW_B],
          surface: ArtifactStatusEditSurface.Bulk,
        }),
        createMockRouteContext({})
      );

      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json.data.results).toEqual([
        { id: ROW_A, status: BATCH_ITEM_APPLIED_STATUS },
        { id: ROW_B, status: BATCH_ITEM_APPLIED_STATUS },
      ]);
      expect(mocks.batchUpdatePriorityPerItem.mock.calls).toEqual([
        [
          [ROW_A, ROW_B],
          Priority.Urgent,
          mockAuthContext.user.organizationId,
          undefined,
          artifactType,
        ],
      ]);
      expect(mocks.captureArtifactPriorityChangeAnalytics.mock.calls).toEqual([
        [
          {
            organizationId: mockAuthContext.user.organizationId,
            userId: mockAuthContext.user.id,
            surface: ArtifactStatusEditSurface.Bulk,
            result: ArtifactPriorityCommitResult.Committed,
            to: Priority.Urgent,
            artifactCount: 2,
          },
        ],
      ]);
      expect(mocks.updateSearchPriority.mock.calls).toEqual([
        [
          { organizationId: mockAuthContext.user.organizationId, entityType },
          [ROW_A, ROW_B],
          Priority.Urgent,
        ],
      ]);
    }
  );

  it("carries an id the session write did not find as that item's failure, and emits for the changed row only", async () => {
    serviceReturns(
      [
        batchItemApplied(ROW_A),
        batchItemFailed(DOC_A, BatchItemFailureCode.ArtifactsNotFound),
      ],
      [ROW_A],
      new Map<string, Priority | null>([[ROW_A, Priority.Medium]])
    );

    const response = await POST(
      kindRequest({
        kind: BatchPriorityArtifactKind.Session,
        documentIds: [DOC_A, ROW_A],
        surface: ArtifactStatusEditSurface.Bulk,
      }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.data.results).toEqual([
      batchItemFailed(DOC_A, BatchItemFailureCode.ArtifactsNotFound),
      { id: ROW_A, status: BATCH_ITEM_APPLIED_STATUS },
    ]);
    expect(mocks.captureBatchPriorityActivity).toHaveBeenCalledTimes(1);
    expect(
      mocks.captureBatchPriorityActivity.mock.calls[0][1].changedIds
    ).toEqual([ROW_A]);
    expect(
      mocks.captureArtifactPriorityChangeAnalytics.mock.calls.map(
        ([input]) => input.artifactCount
      )
    ).toEqual([1]);
    expect(
      mocks.updateSearchPriority.mock.calls.map(([, entityIds]) => entityIds)
    ).toEqual([[ROW_A]]);
  });

  it("emits no artifact_priority_changed when no session row changed", async () => {
    serviceReturns([batchItemApplied(ROW_A)]);

    const response = await POST(
      kindRequest({
        kind: BatchPriorityArtifactKind.Session,
        documentIds: [ROW_A],
        surface: ArtifactStatusEditSurface.Bulk,
      }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(200);
    expect(mocks.emitBatchPrioritySideEffects).toHaveBeenCalledTimes(1);
    expect(mocks.captureArtifactPriorityChangeAnalytics).not.toHaveBeenCalled();
  });

  it("refuses a selection with kind session as a 400, before the service", async () => {
    const response = await POST(
      kindRequest({
        kind: BatchPriorityArtifactKind.Session,
        selection: { query: {} },
      }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain(
      `selection cannot be combined with kind ${BatchPriorityArtifactKind.Session}`
    );
    expect(mocks.batchUpdatePriorityPerItem).not.toHaveBeenCalled();
    expect(mocks.emitBatchPrioritySideEffects).not.toHaveBeenCalled();
  });

  it("refuses a kind outside the vocabulary as a 400, before the service", async () => {
    const response = await POST(
      kindRequest({ kind: "deployment", documentIds: [ROW_A] }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(400);
    expect(mocks.batchUpdatePriorityPerItem).not.toHaveBeenCalled();
  });

  it("treats an explicit kind document as the Document batch, with no search refresh", async () => {
    serviceReturns(
      [batchItemApplied(DOC_A)],
      [DOC_A],
      new Map<string, Priority | null>([[DOC_A, null]])
    );

    const response = await POST(
      kindRequest({
        kind: BatchPriorityArtifactKind.Document,
        documentIds: [DOC_A],
        surface: ArtifactStatusEditSurface.Bulk,
      }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(200);
    expect(mocks.batchUpdatePriorityPerItem.mock.calls).toEqual([
      [
        [DOC_A],
        Priority.Urgent,
        mockAuthContext.user.organizationId,
        undefined,
      ],
    ]);
    expect(mocks.captureArtifactPriorityChangeAnalytics).toHaveBeenCalledTimes(
      1
    );
    expect(mocks.updateSearchPriority).not.toHaveBeenCalled();
  });
});

function kindRequest(body: {
  kind: string;
  documentIds?: string[];
  selection?: { query: Record<string, never> };
  surface?: string;
}) {
  return createMockRequest({
    url: V2_URL,
    method: "POST",
    body: { priority: Priority.Urgent, ...body },
  });
}

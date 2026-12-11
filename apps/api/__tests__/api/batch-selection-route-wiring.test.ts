import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import { BatchQuerySelectionErrorCode } from "@repo/api/src/types/batch-query-selection";
import { DocumentStatus } from "@repo/api/src/types/document";
import { Result } from "@repo/api/src/types/result";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { documentStatusMutationService } from "@/app/documents/document-status-mutation-service";
import type { AuthContext } from "@/lib/auth/with-auth";
import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "../utils/auth-helpers";

const ORGANIZATION_ID = "test-org-id";
const ASSIGNEE_ID = "11111111-1111-4111-8111-111111111111";

let seeded: string[];

const mockWithDb = vi.hoisted(() => vi.fn());
const mockWithDbTx = vi.hoisted(() => vi.fn());
const mockQueryRaw = vi.hoisted(() => vi.fn());

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    withDb: Object.assign(mockWithDb, { tx: mockWithDbTx }),
  };
});

let lockedIds: string[] | null = null;

let mockAuthContext: AuthContext;

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    async (request: unknown, context?: { params: Promise<unknown> }) =>
      handler(mockAuthContext, request, context?.params),
}));
vi.mock(
  "@/app/documents/document-status-mutation-service",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    documentStatusMutationService: {
      batchUpdateStatus: vi.fn(),
    },
  })
);
vi.mock("@/app/documents/batch-status-side-effects", () => ({
  captureBatchStatusActivity: vi.fn(),
  emitBatchStatusSideEffects: vi.fn(),
}));

import { POST } from "@/app/documents/batch-update-status/route";

function resolvedId(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

function seedArtifacts(count: number): string[] {
  return Array.from({ length: count }, (_unused, index) => resolvedId(index));
}

function selectionRequest() {
  return createMockRequest({
    url: "http://localhost:3002/api/documents/batch-update-status",
    method: "POST",
    body: {
      selection: { query: { assigneeId: ASSIGNEE_ID } },
      status: DocumentStatus.InReview,
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAuthContext = createTestAuthContext();
  seeded = [];
  lockedIds = null;
  mockQueryRaw.mockImplementation(() =>
    Promise.resolve((lockedIds ?? seeded).map((id) => ({ id })))
  );
  mockWithDbTx.mockImplementation(
    async (callback: (tx: { $queryRaw: typeof mockQueryRaw }) => unknown) =>
      await callback({ $queryRaw: mockQueryRaw })
  );
  mockWithDb.mockImplementation(
    async (
      callback: (db: {
        $queryRaw: (statement: { sql: string }) => Promise<unknown[]>;
      }) => Promise<unknown>
    ) =>
      await callback({
        $queryRaw: (statement) =>
          Promise.resolve(
            statement.sql.includes("count(*)")
              ? [{ total: seeded.length }]
              : seeded
                  .slice(0, BATCH_MUTATION_ENTITY_LIMIT + 1)
                  .map((id) => ({ id }))
          ),
      })
  );
  vi.mocked(documentStatusMutationService.batchUpdateStatus).mockResolvedValue(
    Result.ok({ updatedIds: [], changedIds: [], transitions: [] })
  );
});

describe("POST /documents/batch-update-status driven by a query selection", () => {
  it("writes the ids the server resolved, which the request never named", async () => {
    seeded = seedArtifacts(3);

    const response = await POST(selectionRequest(), createMockRouteContext({}));

    expect(response.status).toBe(200);
    expect(
      documentStatusMutationService.batchUpdateStatus
    ).toHaveBeenCalledWith(
      [resolvedId(0), resolvedId(1), resolvedId(2)],
      DocumentStatus.InReview,
      ORGANIZATION_ID,
      undefined,
      mockAuthContext.user.id
    );
  });

  it("holds the resolved rows on the write's own transaction, before the write", async () => {
    seeded = seedArtifacts(2);

    await POST(selectionRequest(), createMockRouteContext({}));

    expect(mockWithDbTx).toHaveBeenCalledTimes(1);
    expect(mockQueryRaw).toHaveBeenCalledTimes(1);
    expect(mockQueryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(documentStatusMutationService.batchUpdateStatus).mock
        .invocationCallOrder[0]
    );
  });

  it("drops a row a concurrent delete removed rather than refusing the batch over it", async () => {
    seeded = seedArtifacts(3);
    lockedIds = [resolvedId(0), resolvedId(2)];

    const response = await POST(selectionRequest(), createMockRouteContext({}));

    expect(response.status).toBe(200);
    expect(
      documentStatusMutationService.batchUpdateStatus
    ).toHaveBeenCalledWith(
      [resolvedId(0), resolvedId(2)],
      DocumentStatus.InReview,
      ORGANIZATION_ID,
      undefined,
      mockAuthContext.user.id
    );
  });

  it("refuses when every resolved row is gone by the time the lock runs", async () => {
    seeded = seedArtifacts(2);
    lockedIds = [];

    const response = await POST(selectionRequest(), createMockRouteContext({}));

    expect(response.status).toBe(400);
    expect(
      documentStatusMutationService.batchUpdateStatus
    ).not.toHaveBeenCalled();
    const payload = (await response.json()) as { code?: string };
    expect(payload.code).toBe(BatchQuerySelectionErrorCode.SelectionEmpty);
  });

  it("refuses above the ceiling and never reaches the write", async () => {
    seeded = seedArtifacts(BATCH_MUTATION_ENTITY_LIMIT + 2);

    const response = await POST(selectionRequest(), createMockRouteContext({}));

    expect(response.status).toBe(400);
    expect(
      documentStatusMutationService.batchUpdateStatus
    ).not.toHaveBeenCalled();
    const payload = (await response.json()) as {
      code?: string;
      details?: { limit: number; resolvedTotal: number };
    };
    expect(payload.code).toBe(BatchQuerySelectionErrorCode.SelectionTooLarge);
    expect(payload.details).toEqual({ limit: 500, resolvedTotal: 502 });
  });

  it("still accepts an explicit id list, so an older client is unaffected", async () => {
    const documentIds = [crypto.randomUUID(), crypto.randomUUID()];
    const request = createMockRequest({
      url: "http://localhost:3002/api/documents/batch-update-status",
      method: "POST",
      body: { documentIds, status: DocumentStatus.InReview },
    });

    const response = await POST(request, createMockRouteContext({}));

    expect(response.status).toBe(200);
    expect(
      documentStatusMutationService.batchUpdateStatus
    ).toHaveBeenCalledWith(
      documentIds,
      DocumentStatus.InReview,
      ORGANIZATION_ID,
      undefined,
      mockAuthContext.user.id
    );
    expect(mockWithDb).not.toHaveBeenCalled();
    expect(mockQueryRaw).not.toHaveBeenCalled();
  });
});

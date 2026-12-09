import { AuditActorType } from "@repo/api/src/types/audit";
import { batchItemApplied } from "@repo/api/src/types/batch-mutation-result";
import { IssueStatus } from "@repo/api/src/types/document";
import { DocumentStatusMutationErrorCode } from "@repo/api/src/types/document-status-mutation";
import {
  isUndoableCommand,
  type UndoCommandContext,
  UndoEntityType,
  UndoMutationKind,
} from "@repo/api/src/types/undo-command";
import { undoRegistryEntryFor } from "@repo/api/src/types/undo-command-registry";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/with-auth";
import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "../utils/auth-helpers";

let mockAuthContext: AuthContext;

const mocks = vi.hoisted(() => ({
  batchUpdateStatusPerItem: vi.fn(),
  batchUpdateStatus: vi.fn(),
  dispatchAuditEvents: vi.fn(),
  captureBatchStatusChange: vi.fn(),
  resolveBlocksForChangedArtifacts: vi.fn(),
  activityEventRows: [] as Array<{
    organizationId: string;
    transactionId: string;
  }>,
}));

vi.mock("@repo/database", async (importOriginal) => {
  const run = <T>(fn: (client: unknown) => T): T =>
    fn({
      gitHubIssueMirror: {
        findMany: () => Promise.resolve([]),
        updateMany: () => Promise.resolve({ count: 0 }),
      },
      artifactActivityEvent: {
        findFirst: ({
          where,
        }: {
          where: { organizationId?: string; transactionId?: string };
        }) =>
          Promise.resolve(
            mocks.activityEventRows.find(
              (row) =>
                (where.organizationId === undefined ||
                  row.organizationId === where.organizationId) &&
                (where.transactionId === undefined ||
                  row.transactionId === where.transactionId)
            ) ?? null
          ),
      },
    });
  return {
    ...(await importOriginal<object>()),
    withDb: Object.assign(run, { tx: run }),
  };
});

vi.mock("@/app/integrations/github/issue-sync/schedule", () => ({
  scheduleGitHubIssueSync: vi.fn(),
}));
vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth: (handler: (...args: unknown[]) => Promise<Response>) => {
    return (request: unknown, context?: { params: Promise<unknown> }) =>
      handler(mockAuthContext, request, context?.params);
  },
}));
vi.mock("@/app/documents/document-status-batch-item-service", () => ({
  documentStatusBatchItemService: {
    batchUpdateStatus: mocks.batchUpdateStatusPerItem,
  },
}));
vi.mock(
  "@/app/documents/document-status-mutation-service",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    documentStatusMutationService: {
      batchUpdateStatus: mocks.batchUpdateStatus,
    },
  })
);
vi.mock("@/app/audit/audit-emit-service", () => ({
  dispatchAuditEvents: (...args: unknown[]) =>
    mocks.dispatchAuditEvents(...args),
  userAuditActor: (userId: string) => ({
    actorType: AuditActorType.User,
    actorId: userId,
  }),
}));
vi.mock("@/lib/artifact-activity-capture", () => ({
  captureBatchStatusChange: (...args: unknown[]) =>
    mocks.captureBatchStatusChange(...args),
}));
vi.mock("@/app/documents/blocked-dependent-unblock-service", () => ({
  blockedDependentUnblockService: {
    resolveBlocksForChangedArtifacts: (...args: unknown[]) =>
      mocks.resolveBlocksForChangedArtifacts(...args),
  },
}));

import { POST as updateStatus } from "@/app/documents/batch-update-status/route";
import { POST as updateStatusV2 } from "@/app/documents/batch-update-status/v2/route";
import { batchUpdateStatusValidator } from "@/app/documents/validators";

const DOC_A = "11111111-1111-4111-8111-111111111111";
const DOC_B = "22222222-2222-4222-8222-222222222222";
const DOC_C = "44444444-4444-4444-8444-444444444444";
const FORWARD_TRANSACTION_ID = "55555555-5555-4555-8555-555555555555";
const CALLER_ORG = "test-org-id";
const OTHER_ORG = "other-org-id";
const UNKNOWN_TRANSACTION_ID = "66666666-6666-4666-8666-666666666666";
const FOREIGN_TRANSACTION_ID = "77777777-7777-4777-8777-777777777777";

type AuditEmission = {
  objectId: string;
  detail: { transactionId: string; undoOfTransactionId?: string };
};

function emittedAuditEvents(): AuditEmission[] {
  return mocks.dispatchAuditEvents.mock.calls[0][0] as AuditEmission[];
}

function statusRequest(
  path: string,
  documentIds: string[],
  body: Record<string, unknown>
) {
  return createMockRequest({
    url: `http://localhost:3002${path}`,
    method: "POST",
    body: { documentIds, status: IssueStatus.Done, ...body },
  });
}

function serviceReturns(documentIds: string[], changedIds: string[]) {
  const transitions = changedIds.map((documentId) => ({
    documentId,
    before: IssueStatus.Todo,
    after: IssueStatus.Done,
  }));
  mocks.batchUpdateStatusPerItem.mockResolvedValue({
    resultsById: new Map(
      documentIds.map((id) => [id, batchItemApplied(id)] as const)
    ),
    changedIds,
    transitions,
  });
  mocks.batchUpdateStatus.mockResolvedValue({
    ok: true,
    value: { updatedIds: changedIds, changedIds, transitions },
  });
}

async function runV2(
  documentIds: string[],
  changedIds: string[],
  body: Record<string, unknown> = {}
) {
  serviceReturns(documentIds, changedIds);
  const response = await updateStatusV2(
    statusRequest("/documents/batch-update-status/v2", documentIds, body),
    createMockRouteContext({})
  );
  return response;
}

async function runV1(
  documentIds: string[],
  changedIds: string[],
  body: Record<string, unknown> = {}
) {
  serviceReturns(documentIds, changedIds);
  return await updateStatus(
    statusRequest("/documents/batch-update-status", documentIds, body),
    createMockRouteContext({})
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAuthContext = createTestAuthContext();
  mocks.resolveBlocksForChangedArtifacts.mockResolvedValue(undefined);
  mocks.activityEventRows = [
    { organizationId: CALLER_ORG, transactionId: FORWARD_TRANSACTION_ID },
    { organizationId: OTHER_ORG, transactionId: FOREIGN_TRANSACTION_ID },
  ];
});

describe("an undo names the bulk mutation it reverses (ISS-10458)", () => {
  it("stamps the reversed transaction on every ledger entry and on the receipt", async () => {
    await runV2([DOC_A, DOC_B], [DOC_A, DOC_B], {
      undoOfTransactionId: FORWARD_TRANSACTION_ID,
    });

    const emitted = emittedAuditEvents();
    expect(emitted).toHaveLength(2);
    for (const event of emitted) {
      expect(event.detail.undoOfTransactionId).toBe(FORWARD_TRANSACTION_ID);
    }
    expect(mocks.captureBatchStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({ undoOfTransactionId: FORWARD_TRANSACTION_ID })
    );
  });

  it("keeps the undo's OWN identity distinct from the one it reverses", async () => {
    await runV2([DOC_A], [DOC_A], {
      undoOfTransactionId: FORWARD_TRANSACTION_ID,
    });

    const { detail } = emittedAuditEvents()[0];
    expect(detail.transactionId).toEqual(expect.any(String));
    expect(detail.transactionId).not.toBe(FORWARD_TRANSACTION_ID);
    expect(mocks.captureBatchStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({ transactionId: detail.transactionId })
    );
  });

  it("traces a PARTIAL undo: only the restored rows get receipts, all naming the forward", async () => {
    await runV2([DOC_A, DOC_B, DOC_C], [DOC_A, DOC_C], {
      undoOfTransactionId: FORWARD_TRANSACTION_ID,
    });

    const emitted = emittedAuditEvents();
    expect(emitted.map((event) => event.objectId)).toEqual([DOC_A, DOC_C]);
    expect(
      new Set(emitted.map((event) => event.detail.undoOfTransactionId))
    ).toEqual(new Set([FORWARD_TRANSACTION_ID]));
    expect(mocks.captureBatchStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({
        undoOfTransactionId: FORWARD_TRANSACTION_ID,
        changes: [
          {
            artifactId: DOC_A,
            before: IssueStatus.Todo,
            after: IssueStatus.Done,
          },
          {
            artifactId: DOC_C,
            before: IssueStatus.Todo,
            after: IssueStatus.Done,
          },
        ],
      })
    );
  });

  it("OMITS the key entirely for a batch that is not an undo", async () => {
    await runV2([DOC_A], [DOC_A]);

    const { detail } = emittedAuditEvents()[0];
    expect(Object.hasOwn(detail, "undoOfTransactionId")).toBe(false);
    expect(mocks.captureBatchStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({ undoOfTransactionId: undefined })
    );
  });

  it("stamps the reference on the v1 route too", async () => {
    await runV1([DOC_A], [DOC_A], {
      undoOfTransactionId: FORWARD_TRANSACTION_ID,
    });

    expect(emittedAuditEvents()[0].detail.undoOfTransactionId).toBe(
      FORWARD_TRANSACTION_ID
    );
  });

  it("refuses a reference that is not a minted transaction id, before the write", async () => {
    const response = await runV2([DOC_A], [DOC_A], {
      undoOfTransactionId: "the-batch-before-this-one",
    });

    expect(response.status).toBe(400);
    expect(mocks.batchUpdateStatusPerItem).not.toHaveBeenCalled();
    expect(mocks.dispatchAuditEvents).not.toHaveBeenCalled();
  });
});

describe("an undo may only name a transaction this organization committed", () => {
  it("refuses a well-formed UUID that names no transaction at all", async () => {
    const response = await runV2([DOC_A], [DOC_A], {
      undoOfTransactionId: UNKNOWN_TRANSACTION_ID,
    });

    expect(response.status).toBe(400);
    expect(mocks.batchUpdateStatusPerItem).not.toHaveBeenCalled();
    expect(mocks.dispatchAuditEvents).not.toHaveBeenCalled();
    expect(mocks.captureBatchStatusChange).not.toHaveBeenCalled();
  });

  it("refuses a REAL transaction id belonging to another organization", async () => {
    expect(
      mocks.activityEventRows.some(
        (row) => row.transactionId === FOREIGN_TRANSACTION_ID
      )
    ).toBe(true);

    const response = await runV2([DOC_A], [DOC_A], {
      undoOfTransactionId: FOREIGN_TRANSACTION_ID,
    });

    expect(response.status).toBe(400);
    expect(mocks.batchUpdateStatusPerItem).not.toHaveBeenCalled();
    expect(mocks.dispatchAuditEvents).not.toHaveBeenCalled();
    expect(mocks.captureBatchStatusChange).not.toHaveBeenCalled();
  });

  it("names the field it refused, so a caller can tell which id was bad", async () => {
    const response = await runV2([DOC_A], [DOC_A], {
      undoOfTransactionId: UNKNOWN_TRANSACTION_ID,
    });
    const body = await response.json();

    expect(body.code).toBe(DocumentStatusMutationErrorCode.InvalidReference);
    expect(body.details).toMatchObject({
      field: "undoOfTransactionId",
      id: UNKNOWN_TRANSACTION_ID,
    });
  });

  it("commits an undo naming a transaction THIS organization committed", async () => {
    const response = await runV2([DOC_A], [DOC_A], {
      undoOfTransactionId: FORWARD_TRANSACTION_ID,
    });

    expect(response.status).toBe(200);
    expect(mocks.batchUpdateStatusPerItem).toHaveBeenCalled();
    expect(mocks.captureBatchStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({ undoOfTransactionId: FORWARD_TRANSACTION_ID })
    );
  });

  it("refuses on the v1 route too", async () => {
    const response = await runV1([DOC_A], [DOC_A], {
      undoOfTransactionId: FOREIGN_TRANSACTION_ID,
    });

    expect(response.status).toBe(400);
    expect(mocks.batchUpdateStatus).not.toHaveBeenCalled();
    expect(mocks.dispatchAuditEvents).not.toHaveBeenCalled();
  });
});

describe("the registry's inverse is a body this route accepts", () => {
  it("parses the bulk-status inverse body, reference and all", () => {
    const entry = undoRegistryEntryFor(
      UndoMutationKind.ArtifactBulkStatusChange
    );
    if (!isUndoableCommand(entry)) {
      throw new Error("artifact_bulk_status_change is not declared undoable");
    }
    const context: UndoCommandContext = {
      entity: { type: UndoEntityType.Artifact, ids: [DOC_A] },
      priorValue: { [DOC_A]: IssueStatus.Todo },
      newValue: { [DOC_A]: IssueStatus.Done },
      forwardTransactionId: FORWARD_TRANSACTION_ID,
    };

    for (const call of entry.inverse(context)) {
      const parsed = batchUpdateStatusValidator.safeParse(call.body);
      expect(parsed.error?.message).toBeUndefined();
      expect(parsed.data?.undoOfTransactionId).toBe(FORWARD_TRANSACTION_ID);
    }
  });
});

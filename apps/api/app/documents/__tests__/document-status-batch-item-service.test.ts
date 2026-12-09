import {
  BATCH_ITEM_APPLIED_STATUS,
  BatchItemFailureCode,
  BatchItemFailureStatus,
} from "@repo/api/src/types/batch-mutation-result";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
  statusOptionsForSubtype,
} from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";

const mocks = vi.hoisted(() => ({
  resolveMapped: vi.fn(),
  enqueueMapped: vi.fn(),
  artifactUpdateMany: vi.fn(),
  indexDocumentProjection: vi.fn(),
  queryRaw: vi.fn(),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@/app/integrations/github/issue-sync/status-mapping-service", () => ({
  githubIssueStatusMappingService: {
    resolveNativeBatch: mocks.resolveMapped,
    enqueueResolvedNativeBatch: mocks.enqueueMapped,
  },
}));
vi.mock("@repo/database", () => ({
  ArtifactType: { DOCUMENT: "DOCUMENT" },
  Prisma: {
    join: (values: unknown[], separator = ",") => ({
      sql: values.map(() => "?").join(separator),
      values,
    }),
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      sql: strings.join("?"),
      values,
    }),
  },
  withDb: mocks.withDb,
}));

vi.mock("@/app/documents/document-service", () => ({
  indexDocumentProjection: mocks.indexDocumentProjection,
}));

import { documentStatusBatchItemService } from "../document-status-batch-item-service";

const ORG_ID = "00000000-0000-4000-8000-000000000010";
const MISSING_ID = "00000000-0000-4000-8000-000000000011";
const INVALID_AND_STALE_ID = "00000000-0000-4000-8000-000000000012";
const STALE_ID = "00000000-0000-4000-8000-000000000013";
const ALREADY_AT_TARGET_ID = "00000000-0000-4000-8000-000000000014";
const ELIGIBLE_ID = "00000000-0000-4000-8000-000000000015";

const TARGET = IssueStatus.Done;

function makeTx() {
  return {
    $queryRaw: mocks.queryRaw,
    artifact: { updateMany: mocks.artifactUpdateMany },
  };
}

function lockedRows(
  rows: Array<{ id: string; status: string; subtype: string }>
) {
  mocks.queryRaw.mockResolvedValue(
    [...rows].sort((left, right) => left.id.localeCompare(right.id))
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveMapped.mockResolvedValue({
    targets: [],
    failures: new Map(),
    writableStatuses: new Map(),
  });
  mocks.enqueueMapped.mockResolvedValue({ ok: true, value: undefined });
  const tx = makeTx();
  mocks.withDb.tx.mockImplementation((handler: (db: typeof tx) => unknown) =>
    handler(tx)
  );
  mocks.artifactUpdateMany.mockResolvedValue({ count: 0 });
});

describe("documentStatusBatchItemService.batchUpdateStatus", () => {
  it("classifies every requested id and writes only the eligible rows that move", async () => {
    lockedRows([
      {
        id: INVALID_AND_STALE_ID,
        status: DocumentStatus.Draft,
        subtype: DocumentType.Prd,
      },
      {
        id: STALE_ID,
        status: IssueStatus.InProgress,
        subtype: DocumentType.Feature,
      },
      {
        id: ALREADY_AT_TARGET_ID,
        status: IssueStatus.Done,
        subtype: DocumentType.Feature,
      },
      {
        id: ELIGIBLE_ID,
        status: IssueStatus.InProgress,
        subtype: DocumentType.Feature,
      },
    ]);

    const result = await documentStatusBatchItemService.batchUpdateStatus(
      [
        ELIGIBLE_ID,
        MISSING_ID,
        INVALID_AND_STALE_ID,
        STALE_ID,
        ALREADY_AT_TARGET_ID,
        ELIGIBLE_ID,
      ],
      TARGET,
      ORG_ID,
      {
        [INVALID_AND_STALE_ID]: DocumentStatus.Approved,
        [STALE_ID]: IssueStatus.Todo,
      }
    );

    expect([...result.resultsById.keys()].sort()).toEqual(
      [
        MISSING_ID,
        INVALID_AND_STALE_ID,
        STALE_ID,
        ALREADY_AT_TARGET_ID,
        ELIGIBLE_ID,
      ].sort()
    );
    expect(result.resultsById.get(MISSING_ID)).toEqual({
      id: MISSING_ID,
      status: BatchItemFailureStatus.NotFound,
      code: BatchItemFailureCode.ArtifactsNotFound,
      message: expect.any(String),
    });
    expect(result.resultsById.get(INVALID_AND_STALE_ID)).toMatchObject({
      status: BatchItemFailureStatus.BadRequest,
      code: BatchItemFailureCode.InvalidStatusForSubtype,
      details: {
        documentId: INVALID_AND_STALE_ID,
        currentStatus: DocumentStatus.Draft,
        targetStatus: TARGET,
        subtype: DocumentType.Prd,
        allowedStatuses: [...statusOptionsForSubtype(DocumentType.Prd)],
      },
    });
    expect(result.resultsById.get(STALE_ID)).toMatchObject({
      status: BatchItemFailureStatus.Conflict,
      code: BatchItemFailureCode.StaleStatus,
      details: {
        documentId: STALE_ID,
        currentStatus: IssueStatus.InProgress,
        expectedStatus: IssueStatus.Todo,
      },
    });
    expect(result.resultsById.get(ALREADY_AT_TARGET_ID)).toEqual({
      id: ALREADY_AT_TARGET_ID,
      status: BATCH_ITEM_APPLIED_STATUS,
    });
    expect(result.resultsById.get(ELIGIBLE_ID)).toEqual({
      id: ELIGIBLE_ID,
      status: BATCH_ITEM_APPLIED_STATUS,
    });

    expect(result.changedIds).toEqual([ELIGIBLE_ID]);
    expect(result.transitions).toEqual([
      {
        documentId: ELIGIBLE_ID,
        before: IssueStatus.InProgress,
        after: TARGET,
      },
    ]);
    expect(mocks.artifactUpdateMany).toHaveBeenCalledTimes(1);
    expect(mocks.artifactUpdateMany).toHaveBeenCalledWith({
      data: { status: TARGET },
      where: {
        id: { in: [ELIGIBLE_ID] },
        organizationId: ORG_ID,
        type: "DOCUMENT",
        AND: [sourceVisibleArtifactWhere(ORG_ID)],
      },
    });
  });

  it("writes nothing when every applied row already holds the target status", async () => {
    lockedRows([
      {
        id: ALREADY_AT_TARGET_ID,
        status: IssueStatus.Done,
        subtype: DocumentType.Feature,
      },
    ]);

    const result = await documentStatusBatchItemService.batchUpdateStatus(
      [ALREADY_AT_TARGET_ID, MISSING_ID],
      TARGET,
      ORG_ID
    );

    expect(result.resultsById.get(ALREADY_AT_TARGET_ID)).toEqual({
      id: ALREADY_AT_TARGET_ID,
      status: BATCH_ITEM_APPLIED_STATUS,
    });
    expect(result.changedIds).toEqual([]);
    expect(result.transitions).toEqual([]);
    expect(mocks.artifactUpdateMany).not.toHaveBeenCalled();
  });
});

describe("ISS-9486 ruling 2 — a row already at the target is never stale", () => {
  it("applies an item whose stale expectation meets a row that already holds the target", async () => {
    lockedRows([
      {
        id: ALREADY_AT_TARGET_ID,
        status: TARGET,
        subtype: DocumentType.Feature,
      },
      {
        id: STALE_ID,
        status: IssueStatus.InProgress,
        subtype: DocumentType.Feature,
      },
    ]);

    const result = await documentStatusBatchItemService.batchUpdateStatus(
      [ALREADY_AT_TARGET_ID, STALE_ID],
      TARGET,
      ORG_ID,
      {
        [ALREADY_AT_TARGET_ID]: IssueStatus.Todo,
        [STALE_ID]: IssueStatus.Todo,
      }
    );

    expect(result.resultsById.get(ALREADY_AT_TARGET_ID)).toEqual({
      id: ALREADY_AT_TARGET_ID,
      status: BATCH_ITEM_APPLIED_STATUS,
    });
    expect(result.resultsById.get(STALE_ID)).toMatchObject({
      code: BatchItemFailureCode.StaleStatus,
    });
    expect(result.changedIds).toEqual([]);
  });
});

it("preserves per-item mapping failures and queues the eligible subset once", async () => {
  lockedRows([
    {
      id: ELIGIBLE_ID,
      status: IssueStatus.Todo,
      subtype: DocumentType.Feature,
    },
    { id: STALE_ID, status: IssueStatus.Todo, subtype: DocumentType.Feature },
  ]);
  mocks.resolveMapped.mockResolvedValue({
    targets: [],
    failures: new Map([[STALE_ID, 400]]),
    writableStatuses: new Map(),
  });
  const result = await documentStatusBatchItemService.batchUpdateStatus(
    [ELIGIBLE_ID, STALE_ID],
    TARGET,
    ORG_ID,
    undefined,
    "original-actor"
  );
  expect(result.resultsById.get(STALE_ID)).toMatchObject({
    code: BatchItemFailureCode.GitHubStatusMappingUnavailable,
  });
  expect(result.changedIds).toEqual([ELIGIBLE_ID]);
  expect(mocks.resolveMapped).toHaveBeenCalledTimes(1);
  expect(mocks.enqueueMapped).toHaveBeenCalledWith(
    ORG_ID,
    "original-actor",
    []
  );
});

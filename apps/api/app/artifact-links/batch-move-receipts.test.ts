import { randomUUID } from "node:crypto";
import {
  formatOperationId,
  OperationKind,
  OperationReceiptOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@repo/database", () => ({ withDb: vi.fn() }));
vi.mock("@/lib/operation-receipts/bind-awaiting-claim", () => ({
  bindAwaitingClaimForReceipt: vi.fn(),
}));

import { asTx } from "@/__tests__/utils/db-helpers";
import { createRecorderForRequest } from "@/lib/operation-receipts/operation-receipt-recorder";
import { RECEIPT_ROWS_PER_STATEMENT } from "@/lib/operation-receipts/operation-receipt-writer";
import { batchMoveReceiptRecorder } from "./batch-move-receipts";

const ORGANIZATION_ID = "00000000-0000-4000-8000-000000014191";

type ReceiptRow = {
  targetArtifactId: string;
  outcome: string;
  operationKind: string;
  changedFields: string[];
  route: string;
};

function receiptTx() {
  const tx = {
    artifactOperationReceipt: {
      create: vi.fn(({ data }: { data: ReceiptRow }) =>
        Promise.resolve({ id: randomUUID(), outcome: data.outcome })
      ),
      createManyAndReturn: vi.fn(({ data }: { data: ReceiptRow[] }) =>
        Promise.resolve(
          data.map((row) => ({ id: randomUUID(), outcome: row.outcome }))
        )
      ),
    },
  };
  return tx;
}

describe("batchMoveReceiptRecorder (ISS-14191)", () => {
  it("records every moved row's receipt through one batched insert", async () => {
    const recorder = createRecorderForRequest({
      organizationId: ORGANIZATION_ID,
      principalUserId: randomUUID(),
      source: OperationSource.Api,
      requestedAt: new Date("2026-11-15T00:00:00.000Z"),
      route: "/artifact-links/batch-move",
    });
    const record = batchMoveReceiptRecorder(recorder);
    const tx = receiptTx();

    await record?.(asTx(tx), [
      { artifactId: "parent", before: "project-a", after: "project-b" },
      { artifactId: "child", before: "project-a", after: "project-b" },
      { artifactId: "already-there", before: "project-b", after: "project-b" },
    ]);

    expect(tx.artifactOperationReceipt.create).not.toHaveBeenCalled();
    expect(
      tx.artifactOperationReceipt.createManyAndReturn
    ).toHaveBeenCalledTimes(1);
    const [{ data }] =
      tx.artifactOperationReceipt.createManyAndReturn.mock.calls[0] ?? [];
    expect(
      data?.map(
        ({ targetArtifactId, outcome, operationKind, changedFields }) => ({
          targetArtifactId,
          outcome,
          operationKind,
          changedFields,
        })
      )
    ).toEqual([
      {
        targetArtifactId: "parent",
        outcome: OperationReceiptOutcome.Committed,
        operationKind: OperationKind.Move,
        changedFields: ["projectId"],
      },
      {
        targetArtifactId: "child",
        outcome: OperationReceiptOutcome.Committed,
        operationKind: OperationKind.Move,
        changedFields: ["projectId"],
      },
      {
        targetArtifactId: "already-there",
        outcome: OperationReceiptOutcome.NoOp,
        operationKind: OperationKind.Move,
        changedFields: [],
      },
    ]);
    expect(
      data?.every((row) => row.route === "/artifact-links/batch-move")
    ).toBe(true);
    expect(recorder.receipt).toEqual({
      operationId: expect.any(String),
      outcome: OperationReceiptOutcome.NoOp,
    });
  });
  it("splits receipts past one statement's width into chunks, in order", async () => {
    const recorder = createRecorderForRequest({
      organizationId: ORGANIZATION_ID,
      principalUserId: randomUUID(),
      source: OperationSource.Api,
      requestedAt: new Date("2026-11-15T00:00:00.000Z"),
      route: "/artifact-links/batch-move",
    });
    const tx = receiptTx();
    const changes = Array.from(
      { length: RECEIPT_ROWS_PER_STATEMENT + 1 },
      (_, index) => ({
        artifactId: `artifact-${index}`,
        before: "project-a",
        after: "project-b",
      })
    );

    await batchMoveReceiptRecorder(recorder)?.(asTx(tx), changes);

    const calls = tx.artifactOperationReceipt.createManyAndReturn.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls.map(([{ data }]) => data.length)).toEqual([
      RECEIPT_ROWS_PER_STATEMENT,
      1,
    ]);
    expect(
      calls.flatMap(([{ data }]) => data.map((row) => row.targetArtifactId))
    ).toEqual(changes.map((change) => change.artifactId));
    const lastRows =
      await tx.artifactOperationReceipt.createManyAndReturn.mock.results[1]
        ?.value;
    expect(recorder.receipt?.operationId).toBe(
      formatOperationId(lastRows?.[0]?.id ?? "")
    );
  });
});

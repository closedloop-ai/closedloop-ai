import {
  CustomFieldFilterOperator,
  CustomFieldQueryRejection,
} from "@repo/api/src/types/custom-field-list-query";
import { Result } from "@repo/api/src/types/result";
import { Prisma } from "@repo/database";
import { beforeEach, expect, it, vi } from "vitest";

const mockWithDbTx = vi.hoisted(() => vi.fn());

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    withDb: Object.assign(vi.fn(), { tx: mockWithDbTx }),
  };
});

import {
  DOCUMENT_SUMMARY_SNAPSHOT_TX_TIMEOUT_MS,
  documentSummaryService,
} from "./document-summary-service";

beforeEach(() => {
  mockWithDbTx.mockReset();
});

it("answers a custom-field summary whose snapshot times out as too broad, not a 500", async () => {
  mockWithDbTx.mockRejectedValue(snapshotTimeout());

  const result = await documentSummaryService.summarizeScope(
    {
      organizationId: "org-1",
      customFieldFilters: [
        { fieldId: "field-1", operator: CustomFieldFilterOperator.IsNotEmpty },
      ],
    },
    "user-1"
  );

  expect(result).toEqual(Result.err(CustomFieldQueryRejection.FilterTooBroad));
});

it("lets a timeout on a summary with no custom-field dimension reach the route's 5xx path", async () => {
  mockWithDbTx.mockRejectedValue(snapshotTimeout());

  await expect(
    documentSummaryService.summarizeScope({ organizationId: "org-1" }, "user-1")
  ).rejects.toMatchObject({ code: "P2028" });
});

it("reads the band in one RepeatableRead snapshot on its own budget", async () => {
  mockWithDbTx.mockResolvedValue(Result.ok({}));

  await documentSummaryService.summarizeScope(
    { organizationId: "org-1" },
    "user-1"
  );

  expect(mockWithDbTx).toHaveBeenCalledWith(expect.any(Function), {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    timeout: DOCUMENT_SUMMARY_SNAPSHOT_TX_TIMEOUT_MS,
  });
});

function snapshotTimeout(): Error {
  return Object.assign(new Error("Transaction already closed"), {
    code: "P2028",
  });
}

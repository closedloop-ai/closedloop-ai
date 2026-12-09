import {
  CustomFieldFilterOperator,
  CustomFieldQueryRejection,
} from "@repo/api/src/types/custom-field-list-query";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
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
  readScopedCostPopulation,
  withScopedCostPredicate,
} from "./document-cost-population";
import { DOCUMENT_SUMMARY_SNAPSHOT_TX_TIMEOUT_MS } from "./document-summary-service";

beforeEach(() => {
  mockWithDbTx.mockReset();
});

it("answers a custom-field cost scope whose snapshot times out as too broad, not a 500", async () => {
  mockWithDbTx.mockRejectedValue(snapshotTimeout());

  const result = await readScopedCostPopulation(
    "org-1",
    "user-1",
    {
      customFieldFilters: [
        { fieldId: "field-1", operator: CustomFieldFilterOperator.IsNotEmpty },
      ],
    },
    new Date()
  );

  expect(result).toEqual(Result.err(CustomFieldQueryRejection.FilterTooBroad));
});

it("lets a timeout on a cost scope with no custom-field dimension reach the route's 5xx path", async () => {
  mockWithDbTx.mockRejectedValue(snapshotTimeout());

  await expect(
    readScopedCostPopulation("org-1", "user-1", {}, new Date())
  ).rejects.toMatchObject({ code: "P2028" });
});

it("reads the cost population in one RepeatableRead snapshot on the summary's budget", async () => {
  mockWithDbTx.mockResolvedValue(Result.ok([]));

  await readScopedCostPopulation("org-1", "user-1", {}, new Date());

  expect(mockWithDbTx).toHaveBeenCalledWith(expect.any(Function), {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    timeout: DOCUMENT_SUMMARY_SNAPSHOT_TX_TIMEOUT_MS,
  });
});

it("ISS-13669 keeps listQuery custom-field timeout refusal on the predicate aggregate path", async () => {
  mockWithDbTx.mockRejectedValue(snapshotTimeout());

  const result = await withScopedCostPredicate(
    "org-1",
    "user-1",
    {
      listQuery: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          {
            field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}00000000-0000-4000-8000-0000000000f1`,
            operator: ListFilterOperator.IsNotEmpty,
          },
        ],
      },
    },
    new Date(),
    vi.fn()
  );

  expect(result).toEqual(Result.err(CustomFieldQueryRejection.FilterTooBroad));
});

function snapshotTimeout(): Error {
  return Object.assign(new Error("Transaction already closed"), {
    code: "P2028",
  });
}

import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import { BatchQuerySelectionErrorCode } from "@repo/api/src/types/batch-query-selection";
import { Priority } from "@repo/api/src/types/common";
import {
  CustomFieldFilterOperator,
  CustomFieldQueryRejection,
} from "@repo/api/src/types/custom-field-list-query";
import { DocumentStatus } from "@repo/api/src/types/document";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import type { documentListFilterShape } from "../document-list-validators";
import type { BatchDocumentSelection } from "../validators";
import {
  batchDeleteValidator,
  batchUpdateStatusValidator,
} from "../validators";

const FACET_FIELD_ID = "00000000-0000-4000-8000-000000000001";
const SELECTION_SCOPE = {
  organizationId: "org-1",
  viewerUserId: "user-1",
};

const mockWithDb = vi.hoisted(() => vi.fn());
const mockWithDbTx = vi.hoisted(() => vi.fn());

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    withDb: Object.assign(mockWithDb, { tx: mockWithDbTx }),
  };
});

import {
  BatchSelectionArm,
  resolveBatchSelection,
} from "../batch-selection-resolver";

afterEach(() => {
  vi.clearAllMocks();
});

describe("resolveBatchSelection: an enumerated id list is the caller's", () => {
  it("passes an explicit id list straight through without reading the table", async () => {
    const resolved = await resolveBatchSelection(
      { documentIds: ["caller-1", "caller-2"] },
      SELECTION_SCOPE
    );

    expect(resolved).toEqual({
      ok: true,
      value: {
        arm: BatchSelectionArm.Ids,
        documentIds: ["caller-1", "caller-2"],
      },
    });
    expect(mockWithDb).not.toHaveBeenCalled();
  });
});

describe("resolveBatchSelection: a timed-out snapshot is a refusal, not a 500", () => {
  it("answers a faceted selection whose snapshot times out as too broad", async () => {
    mockWithDbTx.mockRejectedValue(
      Object.assign(new Error("Transaction already closed"), { code: "P2028" })
    );
    const body = batchDeleteValidator.parse({
      selection: {
        query: {
          customFieldFilters: [
            {
              fieldId: FACET_FIELD_ID,
              operator: CustomFieldFilterOperator.IsEmpty,
            },
          ],
        },
      },
    });

    const resolved = await resolveBatchSelection(body, SELECTION_SCOPE);

    expect(resolved.ok ? resolved.value : resolved.error).toMatchObject({
      code: BatchQuerySelectionErrorCode.SelectionFilterRejected,
      details: { reason: CustomFieldQueryRejection.FilterTooBroad },
    });
  });
});

type AssertTrue<T extends true> = T;

type SelectionOmitted =
  | "limit"
  | "offset"
  | "includeTotal"
  | "customFieldSortId"
  | "customFieldSortDir"
  | "sortBy"
  | "sortDir"
  | "groupBy"
  | "pageIndex";

type SelectionCoversEveryListFacet = AssertTrue<
  Exclude<
    keyof z.infer<typeof documentListFilterShape>,
    SelectionOmitted
  > extends keyof BatchDocumentSelection["query"]
    ? true
    : false
>;

describe("a selection carries the same facets the list does", () => {
  it("names every list facet except the page and order keys", () => {
    const coversEveryFacet: SelectionCoversEveryListFacet = true;

    expect(coversEveryFacet).toBe(true);
  });

  it("accepts the ISS-12756 facets through the real wire validator", () => {
    const parsed = batchDeleteValidator.safeParse({
      selection: {
        query: {
          priority: [Priority.High, PRIORITY_UNSET_VALUE],
          tagIds: ["33333333-3333-4333-8333-333333333331"],
          favoritesOnly: true,
        },
      },
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.selection?.query).toEqual({
      favoritesOnly: true,
      priority: [Priority.High, PRIORITY_UNSET_VALUE],
      tagIds: ["33333333-3333-4333-8333-333333333331"],
    });
  });

  it("refuses a partial date window, the same rule the list applies", () => {
    const parsed = batchDeleteValidator.safeParse({
      selection: { query: { dateFrom: "2026-03-10T00:00:00.000Z" } },
    });

    expect(parsed.success).toBe(false);
  });

  it("accepts a complete date window", () => {
    const parsed = batchDeleteValidator.safeParse({
      selection: {
        query: {
          dateField: ArtifactDateField.CreatedAt,
          dateFrom: "2026-03-10T00:00:00.000Z",
          dateTo: "2026-03-20T00:00:00.000Z",
        },
      },
    });

    expect(parsed.success).toBe(true);
  });

  it("refuses a page bound, because a bound is what select-all is defined against", () => {
    const parsed = batchDeleteValidator.safeParse({
      selection: { query: { favoritesOnly: true, limit: 10 } },
    });

    expect(parsed.success).toBe(false);
  });
});

describe("batch bodies name their set exactly one way", () => {
  it("accepts a query selection with no documentIds", () => {
    const parsed = batchUpdateStatusValidator.safeParse({
      selection: { query: { assigneeId: crypto.randomUUID() } },
      status: DocumentStatus.InReview,
    });

    expect(parsed.success).toBe(true);
  });

  it("rejects a body carrying both arms", () => {
    const parsed = batchUpdateStatusValidator.safeParse({
      documentIds: [crypto.randomUUID()],
      selection: { query: {} },
      status: DocumentStatus.InReview,
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects a body carrying neither arm", () => {
    const parsed = batchDeleteValidator.safeParse({});

    expect(parsed.success).toBe(false);
  });

  it("rejects paging keys, so a page can never be submitted as all-results", () => {
    const parsed = batchDeleteValidator.safeParse({
      selection: { query: { limit: 25 } },
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects an optimistic precondition alongside a query selection", () => {
    const documentId = crypto.randomUUID();
    const parsed = batchUpdateStatusValidator.safeParse({
      selection: { query: {} },
      expectedStatusById: { [documentId]: DocumentStatus.Draft },
      status: DocumentStatus.InReview,
    });

    expect(parsed.success).toBe(false);
  });

  it("accepts a native JSON array for customFieldFilters", () => {
    const parsed = batchDeleteValidator.safeParse({
      selection: {
        query: {
          customFieldFilters: [
            {
              fieldId: FACET_FIELD_ID,
              operator: CustomFieldFilterOperator.IsAnyOf,
              values: ["x"],
            },
          ],
        },
      },
    });

    expect(parsed.success).toBe(true);
  });

  it("still accepts the query-string spelling of customFieldFilters", () => {
    const parsed = batchDeleteValidator.safeParse({
      selection: {
        query: {
          customFieldFilters: JSON.stringify([
            {
              fieldId: FACET_FIELD_ID,
              operator: CustomFieldFilterOperator.IsAnyOf,
              values: ["x"],
            },
          ]),
        },
      },
    });

    expect(parsed.success).toBe(true);
  });

  it("accepts native JSON booleans as well as the query-string strings", () => {
    const native = batchDeleteValidator.safeParse({
      selection: {
        query: {
          unassignedProject: true,
          includeArchivedProjects: false,
          favoritesOnly: true,
        },
      },
    });
    const queryString = batchDeleteValidator.safeParse({
      selection: {
        query: {
          unassignedProject: "true",
          includeArchivedProjects: "false",
          favoritesOnly: "true",
        },
      },
    });

    expect(native.success).toBe(true);
    expect(queryString.success).toBe(true);
    expect(native.success && native.data.selection?.query).toEqual(
      queryString.success && queryString.data.selection?.query
    );
  });

  it("reports the precondition conflict once, not once per guarded id", () => {
    const parsed = batchUpdateStatusValidator.safeParse({
      selection: { query: {} },
      expectedStatusById: Object.fromEntries(
        Array.from({ length: 20 }, () => [
          crypto.randomUUID(),
          DocumentStatus.Draft,
        ])
      ),
      status: DocumentStatus.InReview,
    });

    expect(parsed.success).toBe(false);
    const conflicts = parsed.success
      ? []
      : parsed.error.issues.filter((issue) =>
          issue.path.includes("expectedStatusById")
        );
    expect(conflicts).toHaveLength(1);
  });

  it("bounds the deselected id list by the same ceiling the id arm has", () => {
    const parsed = batchDeleteValidator.safeParse({
      selection: {
        query: {},
        excludedIds: Array.from(
          { length: BATCH_MUTATION_ENTITY_LIMIT + 1 },
          () => crypto.randomUUID()
        ),
      },
    });

    expect(parsed.success).toBe(false);
  });
});

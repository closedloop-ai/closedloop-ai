import type { CustomFieldValueDetail } from "@repo/api/src/types/custom-field";
import {
  DOCUMENT_LIST_DEFAULT_RECENCY_DAYS,
  DOCUMENT_LIST_MAX_LIMIT,
  DOCUMENT_LIST_MAX_OFFSET,
  DOCUMENT_LIST_MAX_RECENCY_DAYS,
  DOCUMENT_LIST_MIN_RECENCY_DAYS,
  DocumentListRecency,
  DocumentType,
  DocumentTypeInput,
  type DocumentWithProject,
  type FindDocumentsOptions,
} from "@repo/api/src/types/document";
import { describe, expect, it } from "vitest";
import {
  attachCustomFieldValues,
  buildDocumentTypeFilter,
  resolveDocumentListHasMore,
  resolveDocumentListRecencyDays,
  resolveDocumentListSkip,
  resolveDocumentListTake,
} from "../document-list-query";

describe("document subtype union", () => {
  it("scopes the combined PRD, plan, and document population in one predicate", () => {
    expect(
      buildDocumentTypeFilter({
        types: [
          DocumentType.Prd,
          DocumentType.ImplementationPlan,
          DocumentType.Doc,
        ],
      })
    ).toEqual({
      subtype: {
        in: [
          DocumentType.Prd,
          DocumentType.ImplementationPlan,
          DocumentType.Doc,
        ],
      },
    });
  });

  it("normalizes aliases and intersects a scalar subtype with the union", () => {
    expect(
      buildDocumentTypeFilter({
        type: DocumentType.Doc,
        types: [DocumentType.Prd, DocumentType.Doc],
      })
    ).toEqual({ subtype: { in: [DocumentType.Doc] } });
    expect(
      buildDocumentTypeFilter({
        types: [DocumentTypeInput.Issue, DocumentType.Feature],
      })
    ).toEqual({
      subtype: { in: [DocumentType.Feature, DocumentTypeInput.Issue] },
    });
  });

  it("matches a row stored under either issue spelling, since reads normalize ISSUE to FEATURE (ISS-4397, ISS-12756)", () => {
    expect(buildDocumentTypeFilter({ type: DocumentTypeInput.Issue })).toEqual({
      subtype: { in: [DocumentType.Feature, DocumentTypeInput.Issue] },
    });
  });
});

describe("resolveDocumentListTake", () => {
  it("returns undefined (unbounded) when no limit is supplied", () => {
    expect(resolveDocumentListTake(undefined)).toBeUndefined();
  });

  it("passes a valid limit straight through", () => {
    expect(resolveDocumentListTake(50)).toBe(50);
  });

  it("clamps a limit above the ceiling to DOCUMENT_LIST_MAX_LIMIT", () => {
    expect(resolveDocumentListTake(10_000)).toBe(DOCUMENT_LIST_MAX_LIMIT);
  });

  it("floors a non-positive limit to 1", () => {
    expect(resolveDocumentListTake(0)).toBe(1);
    expect(resolveDocumentListTake(-5)).toBe(1);
  });
});

describe("resolveDocumentListSkip", () => {
  it("returns undefined when the query is unbounded (no take)", () => {
    expect(resolveDocumentListSkip(undefined, 100)).toBeUndefined();
  });

  it("defaults to 0 when a take is present but no offset is supplied", () => {
    expect(resolveDocumentListSkip(200, undefined)).toBe(0);
  });

  it("passes a valid offset straight through alongside a take", () => {
    expect(resolveDocumentListSkip(200, 100)).toBe(100);
  });

  it("passes an offset past DOCUMENT_LIST_MAX_OFFSET through unclamped (ISS-11161)", () => {
    expect(resolveDocumentListSkip(200, DOCUMENT_LIST_MAX_OFFSET + 50)).toBe(
      DOCUMENT_LIST_MAX_OFFSET + 50
    );
  });

  it("floors a negative offset to 0", () => {
    expect(resolveDocumentListSkip(200, -10)).toBe(0);
  });
});

describe("resolveDocumentListHasMore", () => {
  it("reports more when rows remain past this page", () => {
    expect(resolveDocumentListHasMore(0, 50, 137)).toBe(true);
  });

  it("reports no more once the page reaches the total", () => {
    expect(resolveDocumentListHasMore(100, 37, 137)).toBe(false);
  });

  it("does not claim a phantom next page when the LAST page fills exactly", () => {
    expect(resolveDocumentListHasMore(50, 50, 100)).toBe(false);
  });

  it("reports no more for an empty result set", () => {
    expect(resolveDocumentListHasMore(0, 0, 0)).toBe(false);
  });
});

const ORGANIZATION_ID = "org-1";
const USER_ID = "user-1";

function userScopedPagedOptions(
  overrides: Partial<FindDocumentsOptions> = {}
): FindDocumentsOptions & { organizationId: string } {
  return {
    organizationId: ORGANIZATION_ID,
    assigneeId: USER_ID,
    limit: 50,
    ...overrides,
  };
}

describe("resolveDocumentListRecencyDays", () => {
  it("applies NO window when the caller omits the param — omission is legacy", () => {
    expect(
      resolveDocumentListRecencyDays(userScopedPagedOptions())
    ).toBeUndefined();
  });

  it("applies NO window to a bare request either", () => {
    expect(resolveDocumentListRecencyDays({})).toBeUndefined();
  });

  it("treats the explicit all sentinel the same as omission", () => {
    expect(
      resolveDocumentListRecencyDays(
        userScopedPagedOptions({ recencyDays: DocumentListRecency.All })
      )
    ).toBeUndefined();
  });

  it("windows only when a day count is explicitly requested", () => {
    expect(
      resolveDocumentListRecencyDays(
        userScopedPagedOptions({
          recencyDays: DOCUMENT_LIST_DEFAULT_RECENCY_DAYS,
        })
      )
    ).toBe(DOCUMENT_LIST_DEFAULT_RECENCY_DAYS);
  });

  it("honors an explicit window off the user-scoped arm too", () => {
    expect(resolveDocumentListRecencyDays({ recencyDays: 7 })).toBe(7);
  });

  it("clamps an over-large window to the ceiling", () => {
    expect(resolveDocumentListRecencyDays({ recencyDays: 1_000_000 })).toBe(
      DOCUMENT_LIST_MAX_RECENCY_DAYS
    );
  });

  it("floors a zero or negative window rather than letting Math.min pass it through", () => {
    expect(resolveDocumentListRecencyDays({ recencyDays: 0 })).toBe(
      DOCUMENT_LIST_MIN_RECENCY_DAYS
    );
    expect(resolveDocumentListRecencyDays({ recencyDays: -30 })).toBe(
      DOCUMENT_LIST_MIN_RECENCY_DAYS
    );
  });
});

describe("attachCustomFieldValues", () => {
  const documents = [
    { id: "doc-1" },
    { id: "doc-2" },
  ] as unknown as DocumentWithProject[];

  it("groups a flat batch read onto the row each value belongs to", () => {
    const values = [
      { entityId: "doc-1", fieldId: "f1" },
      { entityId: "doc-2", fieldId: "f2" },
      { entityId: "doc-1", fieldId: "f3" },
    ] as unknown as CustomFieldValueDetail[];

    const attached = attachCustomFieldValues(documents, values);

    expect(attached[0]?.customFields).toEqual([values[0], values[2]]);
    expect(attached[1]?.customFields).toEqual([values[1]]);
  });

  it("gives a document with no values an empty array, never undefined", () => {
    const attached = attachCustomFieldValues(documents, []);

    expect(attached[0]?.customFields).toEqual([]);
    expect(attached[1]?.customFields).toEqual([]);
  });
});

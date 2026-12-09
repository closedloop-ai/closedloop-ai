import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFilterClause,
  ListFilterOperator,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  describeFields: vi.fn(),
  describeField: vi.fn(),
}));
vi.mock("./custom-field-list-service", () => ({
  customFieldListService: {
    describeFields: mocks.describeFields,
    describeField: mocks.describeField,
  },
}));

import { resolveDocumentListCustomFields } from "./document-list-custom-field-sql";

const FIELD_ID = "00000000-0000-4000-8000-000000000001";
const OPTION_ID = "00000000-0000-4000-8000-000000000002";
const FIELD_B_ID = "00000000-0000-4000-8000-000000000003";
const FIELD = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}`;

describe("Documents custom option and empty filter SQL", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const descriptor = {
      id: FIELD_ID,
      fieldType: CustomFieldType.Enum,
      isSearchable: true,
      isSortable: true,
    };
    mocks.describeField.mockResolvedValue({ ok: true, value: descriptor });
    mocks.describeFields.mockResolvedValue({
      ok: true,
      value: new Map([[FIELD_ID, descriptor]]),
    });
  });

  it("includes both selected option and missing-value rows", async () => {
    const clause: ListFilterClause = {
      field: FIELD,
      operator: ListFilterOperator.IsAnyOf,
      values: [OPTION_ID],
      includeEmpty: true,
    };
    const result = await resolveDocumentListCustomFields(
      { version: LIST_QUERY_EXPRESSION_VERSION, filters: [clause] },
      "org-1"
    );
    expect(result.ok).toBe(true);
    expect(mocks.describeFields).toHaveBeenCalledExactlyOnceWith(
      [FIELD_ID],
      "org-1",
      CustomFieldEntityType.Document
    );
    if (!result.ok) {
      return;
    }
    const predicate = result.fields[FIELD]?.filter?.(clause);
    expect(predicate?.ok).toBe(true);
    if (!predicate?.ok) {
      return;
    }
    expect(predicate.sql.strings.join(" ")).toContain("OR NOT EXISTS");
  });

  it("resolves filter and facet definitions in one batch", async () => {
    mocks.describeFields.mockResolvedValue({
      ok: true,
      value: new Map([
        [
          FIELD_ID,
          {
            id: FIELD_ID,
            fieldType: CustomFieldType.Enum,
            isSearchable: true,
            isSortable: true,
          },
        ],
        [
          FIELD_B_ID,
          {
            id: FIELD_B_ID,
            fieldType: CustomFieldType.Enum,
            isSearchable: true,
            isSortable: true,
          },
        ],
      ]),
    });
    const result = await resolveDocumentListCustomFields(
      {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          {
            field: FIELD,
            operator: ListFilterOperator.IsAnyOf,
            values: [OPTION_ID],
          },
        ],
      },
      "org-1",
      { facetFields: [`${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_B_ID}`] }
    );
    expect(result.ok).toBe(true);
    expect(mocks.describeFields).toHaveBeenCalledExactlyOnceWith(
      [FIELD_ID, FIELD_B_ID],
      "org-1",
      CustomFieldEntityType.Document
    );
  });
});

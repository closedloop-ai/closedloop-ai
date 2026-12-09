import { describe, expect, it } from "vitest";
import {
  ARTIFACT_STATUS_KEY_VALUES,
  ARTIFACT_STATUS_ROOT_VALUES,
} from "../artifact-status-keys.ts";
import { DocumentStatus, IssueStatus } from "../document.ts";
import {
  CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY,
  customFieldIdOf,
  DOCUMENT_LIST_FACET_FIELDS_PARAM,
  documentListQueryCapabilityFor,
} from "../document-list-query-capabilities.ts";
import { DocumentListField } from "../document-list-query-registry.ts";
import { ListFieldValueFormat } from "../list-query-capability.ts";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  type ListQueryExpression,
  ListSortDirection,
} from "../list-query-expression.ts";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "../list-query-fields.ts";
import { PRIORITY_FILTER_VALUES } from "../priority-filter.ts";

const UUID = "0190a5b2-1c3d-7e4f-8a9b-0c1d2e3f4a5b";
const UPPER_UUID = UUID.toUpperCase();
const CUSTOM = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${UUID}`;
const CUSTOM_TWO = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${UPPER_UUID}`;

function expression(
  partial: Partial<ListQueryExpression>
): ListQueryExpression {
  return { version: LIST_QUERY_EXPRESSION_VERSION, ...partial };
}

describe("customFieldIdOf", () => {
  it("returns the uuid suffix of a custom field", () => {
    expect(customFieldIdOf(CUSTOM)).toBe(UUID);
    expect(customFieldIdOf(CUSTOM_TWO)).toBe(UPPER_UUID);
  });

  it("returns undefined without the prefix", () => {
    expect(customFieldIdOf(UUID)).toBeUndefined();
    expect(customFieldIdOf(DocumentListField.Title)).toBeUndefined();
  });

  it("returns undefined when the suffix is not a uuid", () => {
    expect(
      customFieldIdOf(`${LIST_QUERY_CUSTOM_FIELD_PREFIX}abc`)
    ).toBeUndefined();
    expect(
      customFieldIdOf(`${LIST_QUERY_CUSTOM_FIELD_PREFIX}${UUID}x`)
    ).toBeUndefined();
    expect(customFieldIdOf(LIST_QUERY_CUSTOM_FIELD_PREFIX)).toBeUndefined();
  });
});

describe("CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY", () => {
  it("accepts both lifecycle vocabularies on status, without duplicates", () => {
    const values =
      CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY.fields[DocumentListField.Status]
        ?.values ?? [];
    expect(new Set(values)).toEqual(
      new Set([...Object.values(DocumentStatus), ...Object.values(IssueStatus)])
    );
    expect(new Set(values).size).toBe(values.length);
  });

  it("makes owner sortable and createdBy not, both as nullable uuids", () => {
    const owner =
      CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY.fields[DocumentListField.Owner];
    const createdBy =
      CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY.fields[DocumentListField.CreatedBy];
    expect(owner?.sortable).toBe(true);
    expect(createdBy?.sortable).toBe(false);
    expect(owner?.valueFormat).toBe(ListFieldValueFormat.Uuid);
    expect(owner?.operators).toEqual([
      ListFilterOperator.IsAnyOf,
      ListFilterOperator.IsEmpty,
      ListFilterOperator.IsNotEmpty,
    ]);
  });

  it("exposes the facet param name", () => {
    expect(DOCUMENT_LIST_FACET_FIELDS_PARAM).toBe("facetFields");
  });
});

describe("documentListQueryCapabilityFor", () => {
  it("returns the static capability itself when no custom field is named", () => {
    expect(documentListQueryCapabilityFor(expression({}))).toBe(
      CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY
    );
    expect(
      documentListQueryCapabilityFor(
        expression({
          filters: [
            {
              field: DocumentListField.Status,
              operator: ListFilterOperator.IsAnyOf,
              values: [DocumentStatus.Draft],
            },
          ],
          sorts: [
            {
              field: DocumentListField.Title,
              direction: ListSortDirection.Asc,
            },
          ],
        })
      )
    ).toBe(CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY);
  });

  it("ignores a custom-field id whose suffix is not a uuid", () => {
    const bad = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}nope`;
    expect(
      documentListQueryCapabilityFor(
        expression({
          filters: [{ field: bad, operator: ListFilterOperator.IsEmpty }],
        })
      )
    ).toBe(CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY);
  });

  it("adds an entry for a custom field named in a filter", () => {
    const capability = documentListQueryCapabilityFor(
      expression({
        filters: [{ field: CUSTOM, operator: ListFilterOperator.IsEmpty }],
      })
    );
    expect(capability).not.toBe(CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY);
    expect(capability.fields[CUSTOM]).toEqual({
      operators: [
        ListFilterOperator.IsAnyOf,
        ListFilterOperator.IsEmpty,
        ListFilterOperator.IsNotEmpty,
        ListFilterOperator.IsBetween,
      ],
      sortable: true,
      valueFormat: ListFieldValueFormat.NonBlankString,
      includeEmpty: {
        [ListFilterOperator.IsAnyOf]: [false, true],
        [ListFilterOperator.IsBetween]: [false, true],
      },
    });
    expect(capability.fields[DocumentListField.Title]).toBe(
      CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY.fields[DocumentListField.Title]
    );
    expect(capability.maxClauses).toBe(
      CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY.maxClauses
    );
  });

  it("adds an entry for a custom field named only in a sort", () => {
    const capability = documentListQueryCapabilityFor(
      expression({
        sorts: [{ field: CUSTOM_TWO, direction: ListSortDirection.Desc }],
      })
    );
    expect(capability.fields[CUSTOM_TWO]?.sortable).toBe(true);
    expect(capability.fields[CUSTOM]).toBeUndefined();
  });
});

describe("CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY full table", () => {
  const sortOnly = { operators: [], sortable: true };
  const emptiness = [false, true];
  const anyOfOrEmptiness = [
    ListFilterOperator.IsAnyOf,
    ListFilterOperator.IsEmpty,
    ListFilterOperator.IsNotEmpty,
  ];
  const nullableUuid = (sortable: boolean) => ({
    operators: anyOfOrEmptiness,
    sortable,
    valueFormat: ListFieldValueFormat.Uuid,
    includeEmpty: { [ListFilterOperator.IsAnyOf]: emptiness },
  });
  const timestampRange = {
    operators: [ListFilterOperator.IsBetween],
    sortable: true,
    valueFormat: ListFieldValueFormat.PgTimestamp,
  };

  it("declares every field exactly", () => {
    const fields = CLOUD_DOCUMENT_LIST_QUERY_CAPABILITY.fields;
    expect(fields).toEqual({
      [DocumentListField.Title]: sortOnly,
      [DocumentListField.Slug]: sortOnly,
      [DocumentListField.Type]: sortOnly,
      [DocumentListField.Status]: {
        operators: [ListFilterOperator.IsAnyOf],
        sortable: true,
        values: fields[DocumentListField.Status]?.values,
      },
      [DocumentListField.StatusKey]: {
        operators: [ListFilterOperator.IsAnyOf],
        sortable: false,
        values: ARTIFACT_STATUS_KEY_VALUES,
      },
      [DocumentListField.StatusRoot]: {
        operators: [ListFilterOperator.IsAnyOf],
        sortable: true,
        values: ARTIFACT_STATUS_ROOT_VALUES,
      },
      [DocumentListField.CurrentVersion]: sortOnly,
      [DocumentListField.Priority]: {
        operators: anyOfOrEmptiness,
        sortable: true,
        values: PRIORITY_FILTER_VALUES,
        includeEmpty: { [ListFilterOperator.IsAnyOf]: emptiness },
      },
      [DocumentListField.Owner]: nullableUuid(true),
      [DocumentListField.CreatedBy]: nullableUuid(false),
      [DocumentListField.Updated]: timestampRange,
      [DocumentListField.Created]: timestampRange,
      [DocumentListField.StackRank]: sortOnly,
      [DocumentListField.Tags]: nullableUuid(true),
      [DocumentListField.Favorites]: {
        operators: [ListFilterOperator.IsEmpty, ListFilterOperator.IsNotEmpty],
        sortable: false,
      },
      [DocumentListField.Project]: nullableUuid(true),
    });
    expect(fields[DocumentListField.Status]?.values).toBeDefined();
  });
});

describe("customFieldIdOf prefix and anchor", () => {
  it("rejects a same-length prefix that is not the custom-field prefix", () => {
    const other = "x".repeat(LIST_QUERY_CUSTOM_FIELD_PREFIX.length);
    expect(customFieldIdOf(`${other}${UUID}`)).toBeUndefined();
  });

  it("rejects a uuid preceded by extra characters after the prefix", () => {
    expect(
      customFieldIdOf(`${LIST_QUERY_CUSTOM_FIELD_PREFIX}x${UUID}`)
    ).toBeUndefined();
  });
});

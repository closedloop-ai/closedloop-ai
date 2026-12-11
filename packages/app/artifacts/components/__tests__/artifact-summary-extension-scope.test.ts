import { Priority } from "@repo/api/src/types/common";
import {
  CustomFieldEntityType,
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { CustomFieldFilterOperator } from "@repo/api/src/types/custom-field-list-query";
import { DocumentType } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import { ListFilterOperator } from "@repo/api/src/types/list-query-expression";
import { ISSUE_PRIORITY_COLUMN_ID } from "@repo/app/artifacts/components/artifact-list-model";
import { artifactExtensionFilterScope } from "@repo/app/artifacts/components/artifact-summary-extension-scope";
import { extensionColumnFixture } from "@repo/app/artifacts/test-fixtures/extension-column";
import { documentCustomFieldColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import { getDocumentTypeLabel } from "@repo/app/documents/lib/document-navigation";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { describe, expect, it } from "vitest";

const OPTION_A = "00000000-0000-4000-8000-0000000000a1";
const OPTION_B = "00000000-0000-4000-8000-0000000000a2";
const OPTION_C = "00000000-0000-4000-8000-0000000000a3";

function field(
  id: string,
  fieldType: CustomFieldType,
  overrides: Partial<CustomFieldWithOptions> = {}
): CustomFieldWithOptions {
  return {
    id,
    organizationId: "org-1",
    name: id,
    description: null,
    fieldType,
    createdById: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    precision: null,
    numberFormat: null,
    currencyCode: null,
    customLabel: null,
    customLabelPosition: null,
    isGlobalToOrg: true,
    entityTypes: [CustomFieldEntityType.Document],
    referenceTargetSources: [],
    showInTable: true,
    isSearchable: true,
    isSortable: true,
    enumOptions: [],
    ...overrides,
  };
}

const ENUM = field(
  "00000000-0000-4000-8000-0000000000e1",
  CustomFieldType.Enum,
  {
    enumOptions: [
      {
        id: OPTION_B,
        customFieldId: "e",
        name: "P0",
        color: "",
        enabled: true,
        sortOrder: 0,
      },
      {
        id: OPTION_A,
        customFieldId: "e",
        name: "P0",
        color: "",
        enabled: true,
        sortOrder: 1,
      },
      {
        id: OPTION_C,
        customFieldId: "e",
        name: "P1",
        color: "",
        enabled: true,
        sortOrder: 2,
      },
    ],
  }
);
const TEXT = field(
  "00000000-0000-4000-8000-0000000000e2",
  CustomFieldType.Text
);
const PEOPLE = field(
  "00000000-0000-4000-8000-0000000000e3",
  CustomFieldType.People
);
const NUMBER = field(
  "00000000-0000-4000-8000-0000000000e4",
  CustomFieldType.Number
);
const FIELDS = [ENUM, TEXT, PEOPLE, NUMBER];
const COLUMNS = FIELDS.map((definition) =>
  extensionColumnFixture(documentCustomFieldColumnId(definition.id))
);

function scope(
  id: string,
  filter: { selectedValues?: string[]; min?: number }
) {
  return artifactExtensionFilterScope({ [id]: filter }, COLUMNS, FIELDS);
}

describe("artifactExtensionFilterScope", () => {
  it("maps option-name labels to every option id carrying that name", () => {
    expect(
      scope(documentCustomFieldColumnId(ENUM.id), { selectedValues: ["P0"] })
    ).toEqual({
      expressible: true,
      customFieldFilters: [
        {
          fieldId: ENUM.id,
          operator: CustomFieldFilterOperator.IsAnyOf,
          values: [OPTION_A, OPTION_B],
        },
      ],
      listQueryFilters: [],
    });
  });

  it("maps text labels to the stored text", () => {
    expect(
      scope(documentCustomFieldColumnId(TEXT.id), {
        selectedValues: ["b", "a"],
      }).customFieldFilters
    ).toEqual([
      {
        fieldId: TEXT.id,
        operator: CustomFieldFilterOperator.IsAnyOf,
        values: ["a", "b"],
      },
    ]);
  });

  it("scopes nothing from a stale Type filter", () => {
    const label = getDocumentTypeLabel(DocumentType.Prd) ?? "";
    expect(scope("document-type", { selectedValues: [label] })).toEqual({
      expressible: true,
      customFieldFilters: [],
      listQueryFilters: [],
    });
  });

  it("leaves people labels, ranges and fields the server will not filter unscoped", () => {
    expect(
      scope(documentCustomFieldColumnId(PEOPLE.id), { selectedValues: ["Ada"] })
        .expressible
    ).toBe(false);
    expect(
      scope(documentCustomFieldColumnId(NUMBER.id), { min: 3 }).expressible
    ).toBe(false);
    expect(
      artifactExtensionFilterScope(
        { [documentCustomFieldColumnId(ENUM.id)]: { selectedValues: ["P0"] } },
        COLUMNS,
        [{ ...ENUM, filterOperators: [CustomFieldFilterOperator.IsEmpty] }]
      ).expressible
    ).toBe(false);
  });

  it("ignores a filter on a column the list does not render, as the list does", () => {
    expect(scope("custom-retired", { selectedValues: ["x"] })).toEqual({
      expressible: true,
      customFieldFilters: [],
      listQueryFilters: [],
    });
  });

  describe("the built-in Priority column", () => {
    const priorityScope = (selectedValues: string[]) =>
      artifactExtensionFilterScope(
        { [ISSUE_PRIORITY_COLUMN_ID]: { selectedValues } },
        [extensionColumnFixture(ISSUE_PRIORITY_COLUMN_ID)],
        []
      );

    it("scopes the selected priorities as a list-query clause", () => {
      expect(priorityScope([Priority.Urgent, Priority.High])).toEqual({
        expressible: true,
        customFieldFilters: [],
        listQueryFilters: [
          {
            field: DocumentListField.Priority,
            operator: ListFilterOperator.IsAnyOf,
            values: [Priority.High, Priority.Urgent],
          },
        ],
      });
    });

    it("scopes No value alone as emptiness, and beside a priority as includeEmpty", () => {
      expect(priorityScope([ARTIFACT_GROUP_NO_VALUE]).listQueryFilters).toEqual(
        [
          {
            field: DocumentListField.Priority,
            operator: ListFilterOperator.IsEmpty,
          },
        ]
      );
      expect(
        priorityScope([Priority.Low, ARTIFACT_GROUP_NO_VALUE]).listQueryFilters
      ).toEqual([
        {
          field: DocumentListField.Priority,
          operator: ListFilterOperator.IsAnyOf,
          values: [Priority.Low],
          includeEmpty: true,
        },
      ]);
    });

    it("refuses a value that is not a priority rather than sending it", () => {
      expect(priorityScope(["Someday"]).expressible).toBe(false);
    });
  });
});

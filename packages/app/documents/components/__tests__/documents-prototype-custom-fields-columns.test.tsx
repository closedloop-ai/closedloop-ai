import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CustomFieldEntityType,
  CustomFieldType,
  type CustomFieldValueDetail,
  type CustomFieldWithOptions,
  ReferenceTargetSource,
} from "@repo/api/src/types/custom-field";
import { DocumentStatus } from "@repo/api/src/types/document";
import type { CustomFieldTableCell } from "@repo/app/custom-fields/components/custom-field-table-cell";
import {
  type GenericArtifact,
  genericArtifacts,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import type { TableAddFieldDialog } from "@repo/design-system/components/ui/table-add-field-dialog";
import { act, render, renderHook, screen } from "@testing-library/react";
import { type ComponentProps, isValidElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  documentCustomFieldColumnId,
  documentCustomFieldCreationValues,
  documentCustomFieldIdFromColumnId,
  useDocumentsPrototypeCustomFields,
} from "../documents-prototype-custom-fields";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  updateValue: vi.fn(),
  search: vi.fn(),
  fields: vi.fn(),
  users: vi.fn(),
}));
vi.mock("@repo/app/custom-fields/hooks/use-custom-fields", () => ({
  useCustomFields: mocks.fields,
  useCreateCustomField: () => ({ mutateAsync: mocks.create }),
  useUpdateCustomField: () => ({ mutateAsync: mocks.update }),
  useUpdateCustomFieldValueForEntityType: () => ({
    mutateAsync: mocks.updateValue,
  }),
  useCustomFieldReferenceTargetSearch: () => mocks.search,
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: mocks.users,
}));

const TEXT = field("text", CustomFieldType.Text, { isSortable: false });
const NUMBER = field("num", CustomFieldType.Number, { isSearchable: false });
const ENUM = field("enum", CustomFieldType.Enum);
const REFERENCE = field("ref", CustomFieldType.Reference);
const HIDDEN = field("hidden", CustomFieldType.Text, { showInTable: false });
const OTHER_ENTITY = field("session-only", CustomFieldType.Text, {
  entityTypes: [CustomFieldEntityType.Session],
});

function setup(definitions: CustomFieldWithOptions[]) {
  mocks.fields.mockReturnValue({ data: definitions });
  return renderHook(useDocumentsPrototypeCustomFields, {
    wrapper: createWrapperWithClient(createTestQueryClient()),
  });
}

describe("Documents prototype custom fields: visibility and cells", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.users.mockReturnValue({ data: [] });
  });

  it.each([
    ["loading", { data: undefined, isSuccess: false, isError: false }, false],
    ["errored", { data: undefined, isSuccess: false, isError: true }, false],
    ["loaded", { data: [TEXT], isSuccess: true, isError: false }, true],
  ] as const)(
    "AC-006 AC-007 reports custom-field definitions %s",
    (_state, query, definitionsLoaded) => {
      mocks.fields.mockReturnValue(query);
      const { result } = renderHook(useDocumentsPrototypeCustomFields, {
        wrapper: createWrapperWithClient(createTestQueryClient()),
      });
      expect(result.current.definitionsLoaded).toBe(definitionsLoaded);
    }
  );

  it("shows only Document-scoped fields flagged showInTable as columns", () => {
    const { result } = setup([TEXT, HIDDEN, OTHER_ENTITY, NUMBER]);
    expect(result.current.columns.map((column) => column.id)).toEqual([
      "custom-text",
      "custom-num",
    ]);
  });

  it("AC-007 retains a Document field targeting Issues and omits a field without Document applicability", () => {
    const issueReference = field("issue-reference", CustomFieldType.Reference, {
      entityTypes: [CustomFieldEntityType.Document],
      referenceTargetSources: [ReferenceTargetSource.Issue],
    });
    const { result } = setup([issueReference, OTHER_ENTITY]);
    expect(result.current.columns.map((column) => column.id)).toEqual([
      "custom-issue-reference",
    ]);
    expect(result.current.columns[0]).toMatchObject({
      filterable: true,
      sortable: false,
      groupable: true,
    });
  });

  it("returns undefined for a column id that is not a visible custom field", () => {
    const { result } = setup([TEXT]);
    expect(
      result.current.renderCell(createMockDocument(), "custom-hidden")
    ).toBeUndefined();
  });

  it("renders Unavailable when the document carries no custom-field payload", () => {
    const { result } = setup([TEXT]);
    const cell = result.current.renderCell(
      createMockDocument({ customFields: undefined }),
      "custom-text"
    );
    render(<div>{cell}</div>);
    expect(screen.getByTitle("Unavailable")).toBeInTheDocument();
  });

  it("hands the cell the matching value and loads reference options scoped to the document", async () => {
    mocks.search.mockResolvedValue([]);
    const { result } = setup([TEXT, ENUM]);
    const match = value({
      customFieldId: "enum",
      fieldType: CustomFieldType.Enum,
    });
    const other = value({ customFieldId: "text" });
    const cell = result.current.renderCell(
      createMockDocument({ customFields: [other, match] }),
      "custom-enum"
    );
    if (!isValidElement<ComponentProps<typeof CustomFieldTableCell>>(cell)) {
      throw new Error("Missing custom-field cell");
    }
    expect(cell.props.value).toBe(match);
    expect(cell.props.field).toBe(ENUM);
    expect(cell.props.ownerEntityId).toBe("artifact-123");
    await cell.props.loadReferenceOptions?.("abc");
    expect(mocks.search).toHaveBeenCalledWith("enum", "abc", "artifact-123");
  });

  it("passes no value to the cell when the document has no value for that field", () => {
    const { result } = setup([TEXT]);
    const cell = result.current.renderCell(
      createMockDocument({ customFields: [] }),
      "custom-text"
    );
    if (!isValidElement<ComponentProps<typeof CustomFieldTableCell>>(cell)) {
      throw new Error("Missing custom-field cell");
    }
    expect(cell.props.value).toBeUndefined();
  });

  it("enables the people lookup only when a People column is visible", () => {
    setup([TEXT]);
    expect(mocks.users).toHaveBeenLastCalledWith({ enabled: false });
    setup([TEXT, field("who", CustomFieldType.People)]);
    expect(mocks.users).toHaveBeenLastCalledWith({ enabled: true });
  });

  it("ignores a select-existing request for a field that is not available", async () => {
    const { result } = setup([TEXT, OTHER_ENTITY]);
    const created = vi.fn();
    const dialog = result.current.renderDialog(true, vi.fn(), created);
    if (!isValidElement<ComponentProps<typeof TableAddFieldDialog>>(dialog)) {
      throw new Error("Missing add-field dialog");
    }
    await act(async () => {
      await dialog.props.onSelectExisting?.("text");
      await dialog.props.onSelectExisting?.("missing");
    });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(created).not.toHaveBeenCalled();
  });
});

describe("Documents prototype custom fields: column accessors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.users.mockReturnValue({ data: [] });
  });

  it("combines the field flags with type capabilities for sort, filter and group", () => {
    const { result } = setup([TEXT, NUMBER, ENUM, REFERENCE]);
    const [text, number, enumeration, reference] = result.current.columns;
    expect(text).toMatchObject({
      sortable: false,
      filterable: true,
      groupable: false,
    });
    expect(number).toMatchObject({
      sortable: true,
      filterable: false,
      groupable: false,
    });
    expect(enumeration).toMatchObject({
      sortable: true,
      filterable: true,
      groupable: true,
    });
    expect(reference).toMatchObject({ sortable: false, groupable: true });
  });

  it("exposes a numeric range accessor only for range-filtered field types", () => {
    const { result } = setup([TEXT, NUMBER]);
    const [text, number] = result.current.columns;
    expect(text?.filterRange).toBeUndefined();
    expect(number?.filterRange?.(artifact({ "custom-num:sort": 7 }))).toBe(7);
    expect(
      number?.filterRange?.(artifact({ "custom-num:sort": "seven" }))
    ).toBeNaN();
    expect(number?.filterRange?.(artifact(undefined))).toBeNaN();
  });

  it("reads sort, filter and group values from creation values with safe fallbacks", () => {
    const { result } = setup([ENUM]);
    const [column] = result.current.columns;
    const filled = artifact({
      "custom-enum": ["Open", "Closed"],
      "custom-enum:sort": "Open, Closed",
    });
    expect(column?.sortValue?.(filled)).toBe("Open, Closed");
    expect(column?.filterValues?.(filled)).toEqual(["Open", "Closed"]);
    expect(column?.groupValue?.(filled)).toBe("Open, Closed");

    expect(column?.sortValue?.(artifact({ "custom-enum:sort": 3 }))).toBe(3);
    const empty = artifact({ "custom-enum": "not-an-array" });
    expect(column?.sortValue?.(empty)).toBe("");
    expect(column?.filterValues?.(empty)).toEqual([]);
    expect(column?.groupValue?.(empty)).toBe("");
    expect(column?.sortValue?.(artifact(undefined))).toBe("");
  });

  it("renders Unavailable from the column-level cell renderer", () => {
    const { result } = setup([TEXT]);
    const [column] = result.current.columns;
    render(<div>{column?.renderCell(artifact(undefined))}</div>);
    expect(screen.getByTitle("Unavailable")).toBeInTheDocument();
  });
});

describe("Documents prototype custom fields: ids and creation values", () => {
  it("round-trips a field id through its column id and rejects other columns", () => {
    expect(
      documentCustomFieldIdFromColumnId(documentCustomFieldColumnId("abc"))
    ).toBe("abc");
    expect(documentCustomFieldIdFromColumnId("status")).toBeNull();
  });

  it("derives labels per field type and sort keys from labels when no typed value exists", () => {
    const option = (name: string) => ({
      id: name,
      customFieldId: "x",
      name,
      color: "green",
      enabled: true,
      sortOrder: 0,
    });
    const user = (firstName: string | null, lastName: string | null) => ({
      id: `${firstName}${lastName}`,
      email: "a@example.com",
      firstName,
      lastName,
      avatarUrl: null,
    });
    const target = (name: string) => ({
      id: name,
      slug: null,
      name,
      artifactType: ArtifactType.Document,
      subtype: null,
      status: DocumentStatus.Draft,
    });
    const values = documentCustomFieldCreationValues(
      createMockDocument({
        customFields: [
          value({
            customFieldId: "e1",
            fieldType: CustomFieldType.Enum,
            enumValue: option("Open"),
          }),
          value({ customFieldId: "e2", fieldType: CustomFieldType.Enum }),
          value({
            customFieldId: "m",
            fieldType: CustomFieldType.MultiEnum,
            multiEnumValues: [option("A"), option("B")],
          }),
          value({
            customFieldId: "p",
            fieldType: CustomFieldType.People,
            peopleValues: [user("Ada", "Lovelace"), user("Grace", "Hopper")],
          }),
          value({
            customFieldId: "r",
            fieldType: CustomFieldType.Reference,
            referenceValues: [target("Doc one")],
          }),
          value({
            customFieldId: "rm",
            fieldType: CustomFieldType.ReferenceMulti,
            referenceValues: [target("Doc two"), target("Doc three")],
          }),
          value({
            customFieldId: "t",
            fieldType: CustomFieldType.Text,
            displayValue: "hello",
          }),
          value({ customFieldId: "t2", fieldType: CustomFieldType.Text }),
          value({
            customFieldId: "n0",
            fieldType: CustomFieldType.Number,
            numberValue: 0,
            displayValue: "0",
          }),
        ],
      })
    );
    expect(values).toMatchObject({
      "custom-e1": ["Open"],
      "custom-e1:sort": "Open",
      "custom-e2": [],
      "custom-e2:sort": "",
      "custom-m": ["A", "B"],
      "custom-m:sort": "A, B",
      "custom-p": ["Ada Lovelace", "Grace Hopper"],
      "custom-r": ["Doc one"],
      "custom-rm": ["Doc two", "Doc three"],
      "custom-rm:sort": "Doc two, Doc three",
      "custom-t": ["hello"],
      "custom-t2": [],
      "custom-n0": ["0"],
      "custom-n0:sort": 0,
    });
  });
});

function field(
  id: string,
  fieldType: CustomFieldType,
  overrides: Partial<CustomFieldWithOptions> = {}
): CustomFieldWithOptions {
  const timestamp = new Date("2026-10-01T00:00:00Z");
  return {
    id,
    organizationId: "org-1",
    name: id,
    description: null,
    fieldType,
    createdById: null,
    createdAt: timestamp,
    updatedAt: timestamp,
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

function value(
  overrides: Partial<CustomFieldValueDetail>
): CustomFieldValueDetail {
  return {
    id: "value-1",
    customFieldId: "text",
    entityId: "artifact-123",
    name: "text",
    fieldType: CustomFieldType.Text,
    displayValue: null,
    showInTable: true,
    textValue: null,
    numberValue: null,
    dateValue: null,
    enumValue: null,
    multiEnumValues: [],
    peopleValues: [],
    referenceValues: [],
    ...overrides,
  };
}

function artifact(
  creationValues: GenericArtifact["creationValues"]
): GenericArtifact {
  const base = genericArtifacts.at(0);
  if (!base) {
    throw new Error("Missing generic artifact fixture");
  }
  return { ...base, creationValues };
}

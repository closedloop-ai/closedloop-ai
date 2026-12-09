import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CustomFieldType,
  type CustomFieldValueDetail,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { pagedListCellId } from "@repo/app/shared/hooks/use-paged-list-cells";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { describe, expect, it } from "vitest";
import {
  createSessionCustomFieldFixture,
  createSessionTableRowFixture,
} from "../session-list-fixtures";
import {
  type SessionsCustomFieldsController,
  sessionsCustomFieldColumnId,
} from "../sessions-list-custom-fields";
import { buildSessionsKeysetGroups } from "../sessions-list-keyset-groups";
import { SESSIONS_EMPTY_BAND_LABEL } from "../sessions-list-surface-rows";

const STAGE = field("stage", CustomFieldType.Enum, [
  { id: "opt-todo", name: "To do" },
  { id: "opt-done", name: "Done" },
]);
const SPEC = field("spec", CustomFieldType.Reference);
const DUE = field("due", CustomFieldType.Date);
const OWNERS = field("owners", CustomFieldType.People);

describe("buildSessionsKeysetGroups custom-field bands (PLN-2230 T-6.6)", () => {
  it("names an ENUM band by its loaded row's value, an unloaded one by its option, and the empty band as before", () => {
    const bands = buildSessionsKeysetGroups({
      cellRowIds: { [pagedListCellId("opt-todo", null)]: ["s-1"] },
      customFields: controller([STAGE], {
        "s-1": [value(STAGE, "s-1", "To do (cached)")],
      }),
      grouping: primary(STAGE.id),
      headers: [
        { key: "opt-todo", count: 4 },
        { key: "opt-done", count: 2 },
        { key: "opt-gone", count: 1 },
        { key: null, count: 3 },
      ],
      rows: [createSessionTableRowFixture({ id: "s-1" })],
    });

    expect(
      bands.map(({ key, label, count }) => ({ key, label, count }))
    ).toEqual([
      { key: "opt-todo", label: "To do (cached)", count: 4 },
      { key: "opt-done", label: "Done", count: 2 },
      { key: "opt-gone", label: "opt-gone", count: 1 },
      {
        key: ARTIFACT_GROUP_NO_VALUE,
        label: SESSIONS_EMPTY_BAND_LABEL,
        count: 3,
      },
    ]);
  });

  it("names an unloaded REFERENCE band by the name its header carries, with no row or controller loaded", () => {
    const bands = buildSessionsKeysetGroups({
      cellRowIds: {},
      grouping: primary(SPEC.id),
      headers: [{ key: "target-8", count: 1, label: "PRD-8" }],
      rows: [],
    });

    expect(bands.map(({ key, label }) => ({ key, label }))).toEqual([
      { key: "target-8", label: "PRD-8" },
    ]);
  });

  it("names an unloaded REFERENCE band whose header carries no name from any loaded row holding its target", () => {
    const elsewhere = {
      ...value(SPEC, "s-9", "PRD-7"),
      referenceValues: [target("target-7")],
    };
    const bands = buildSessionsKeysetGroups({
      cellRowIds: {},
      customFields: controller([SPEC], { "s-9": [elsewhere] }),
      grouping: primary(SPEC.id),
      headers: [{ key: "target-7", count: 2 }],
      rows: [],
    });

    expect(bands.map(({ key, label }) => ({ key, label }))).toEqual([
      { key: "target-7", label: "PRD-7" },
    ]);
  });

  it("names a PEOPLE band keyed by a digest by the names its header carries", () => {
    const bands = buildSessionsKeysetGroups({
      cellRowIds: {},
      customFields: controller([OWNERS], {}),
      grouping: primary(OWNERS.id),
      headers: [{ key: "d1g3st", count: 2, label: "Ann A., Bo B." }],
      rows: [],
    });

    expect(bands.map(({ key, label }) => ({ key, label }))).toEqual([
      { key: "d1g3st", label: "Ann A., Bo B." },
    ]);
  });

  it("names a DATE band by its key, the display value the server grouped on", () => {
    const bands = buildSessionsKeysetGroups({
      cellRowIds: {},
      customFields: controller([DUE], {}),
      grouping: primary(DUE.id),
      headers: [{ key: "Dec 1, 2026", count: 2 }],
      rows: [],
    });

    expect(bands.map(({ key, label }) => ({ key, label }))).toEqual([
      { key: "Dec 1, 2026", label: "Dec 1, 2026" },
    ]);
  });
});

function primary(fieldId: string): TableGroupingState {
  return {
    ...EMPTY_TABLE_GROUPING,
    primary: {
      fieldId: sessionsCustomFieldColumnId(fieldId),
      order: TableGroupOrder.Custom,
      showEmptyGroups: false,
    },
  };
}

function controller(
  fields: CustomFieldWithOptions[],
  values: Record<string, CustomFieldValueDetail[]>
): SessionsCustomFieldsController {
  return { fields, valuesBySessionId: new Map(Object.entries(values)) };
}

function field(
  id: string,
  fieldType: CustomFieldType,
  options: { id: string; name: string }[] = []
): CustomFieldWithOptions {
  return createSessionCustomFieldFixture({
    id,
    name: id,
    fieldType,
    enumOptions: options.map((option, sortOrder) => ({
      ...option,
      customFieldId: id,
      color: "blue",
      enabled: true,
      sortOrder,
    })),
  });
}

function value(
  customField: CustomFieldWithOptions,
  entityId: string,
  displayValue: string
): CustomFieldValueDetail {
  return {
    customFieldId: customField.id,
    dateValue: null,
    displayValue,
    entityId,
    enumValue: null,
    fieldType: customField.fieldType,
    id: `${customField.id}-${entityId}`,
    multiEnumValues: [],
    name: customField.name,
    numberValue: null,
    peopleValues: [],
    referenceValues: [],
    showInTable: true,
    textValue: null,
  };
}

function target(id: string) {
  return {
    id,
    slug: "PRD-7",
    name: "Spec",
    artifactType: ArtifactType.Document,
    subtype: null,
    status: DocumentStatus.Draft,
  };
}

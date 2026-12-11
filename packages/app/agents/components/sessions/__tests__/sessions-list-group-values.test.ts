import type {
  CustomFieldValueDetail,
  CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
  NumberFormat,
} from "@repo/api/src/types/custom-field";
import { GROUP_EMPTY_VALUE } from "@repo/api/src/types/custom-field-capabilities";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import {
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { describe, expect, it } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import {
  type SessionsCustomFieldsController,
  sessionsCustomFieldGroupContribution,
} from "../sessions-list-custom-fields";
import {
  SESSIONS_GROUP_FIELDS,
  sessionsGroupCanonicalValue,
} from "../sessions-list-group-values";
import { resolveCustomFieldGroups } from "../sessions-list-surface-model";
import {
  buildGroups,
  GROUPABLE_COLUMN_IDS,
} from "../sessions-list-surface-rows";
import {
  SESSIONS_CUSTOM_FIELD_COLUMN_PREFIX,
  UNASSIGNED_OWNER_ID,
} from "../sessions-list-view-state";

function grouping(
  primaryFieldId: string | null,
  secondaryFieldId: string | null = null
): TableGroupingState {
  return {
    primary: {
      fieldId: primaryFieldId,
      order: TableGroupOrder.Ascending,
      showEmptyGroups: false,
    },
    secondary: {
      fieldId: secondaryFieldId,
      order: TableGroupOrder.Ascending,
      showEmptyGroups: false,
    },
  };
}

function rows(...overrides: Partial<SessionTableRow>[]): SessionTableRow[] {
  return overrides.map((override, index) =>
    createSessionTableRowFixture({ id: `ses-${index}`, ...override })
  );
}

function onlyBand(field: string, given: SessionTableRow[]) {
  const groups = buildGroups(given, grouping(field));
  const band = groups[0];
  if (groups.length !== 1 || !band) {
    throw new Error(
      `expected exactly one band for "${field}", built ${groups.length}`
    );
  }
  return band;
}

describe("the groupable column set is DERIVED from the field table", () => {
  it("names exactly the fields that declared themselves", () => {
    expect([...GROUPABLE_COLUMN_IDS].sort()).toEqual([
      "harness",
      "model",
      "owner",
      "priority",
      "status",
    ]);
    expect([...GROUPABLE_COLUMN_IDS].sort()).toEqual(
      Object.keys(SESSIONS_GROUP_FIELDS).sort()
    );
  });
});

describe("status bands carry a LIFECYCLE value, never a displayed one", () => {
  it("gives a failed band the stored lifecycle status behind its label", () => {
    const band = onlyBand("status", rows({ status: SESSION_STATUS.ERROR }));

    expect(band.label).toBe("Failed");
    expect(band.value).toBe(SESSION_STATUS.ERROR);
    expect(band.droppable).toBe(true);
  });

  it("refuses a WAITING band, which no producer stores", () => {
    const band = onlyBand("status", rows({ status: "waiting" }));

    expect(band.value).toBeUndefined();
    expect(band.droppable).toBe(false);
  });

  it.each(["stale", "unknown"])("refuses a %s band", (status) => {
    const band = onlyBand("status", rows({ status }));

    expect(band.value).toBeUndefined();
    expect(band.droppable).toBe(false);
  });

  it("refuses a retired or version-skewed spelling", () => {
    const band = onlyBand("status", rows({ status: "abandoned" }));

    expect(band.value).toBeUndefined();
    expect(band.droppable).toBe(false);
  });

  it("refuses the whole band when a skewed row joins a real one", () => {
    const band = onlyBand(
      "status",
      rows({ status: SESSION_STATUS.ACTIVE }, { status: "abandoned" })
    );

    expect(band.items).toHaveLength(2);
    expect(band.value).toBeUndefined();
    expect(band.droppable).toBe(false);
  });
});

describe("owner bands are read-only (ISS-13560)", () => {
  it("heads an unowned band with the unassigned label and no drop value", () => {
    const band = onlyBand("owner", rows({ user: null }));

    expect(band.label).toBe(UNASSIGNED_ASSIGNEE_LABEL);
    expect(band.value).toBeUndefined();
    expect(band.droppable).toBe(false);
  });

  it("heads an owned band with the name and offers no drop value", () => {
    const band = onlyBand(
      "owner",
      rows({ user: { id: "user-abc", name: "Jane Doe" } })
    );

    expect(band.label).toBe("Jane Doe");
    expect(band.value).toBeUndefined();
    expect(band.droppable).toBe(false);
  });

  it("gives two people sharing a display name two bands, none droppable", () => {
    const groups = buildGroups(
      rows(
        { user: { id: "user-abc", name: "Jane Doe" } },
        { user: { id: "user-xyz", name: "Jane Doe" } },
        { user: { id: "user-abc", name: "Jane Doe" } }
      ),
      grouping("owner")
    );

    expect(groups.map((band) => band.label)).toEqual(["Jane Doe", "Jane Doe"]);
    expect(groups.map((band) => band.items.map((row) => row.id))).toEqual([
      ["ses-0", "ses-2"],
      ["ses-1"],
    ]);
    expect(groups.some((band) => band.droppable)).toBe(false);
  });

  it("orders owner bands by the name a reader scans, not by id", () => {
    const groups = buildGroups(
      rows(
        { user: { id: "a-id", name: "Zoe" } },
        { user: { id: "z-id", name: "Anouk" } }
      ),
      grouping("owner")
    );

    expect(groups.map((band) => band.label)).toEqual(["Anouk", "Zoe"]);
  });

  it("keeps unowned rows in ONE unassigned band", () => {
    const band = onlyBand("owner", rows({ user: null }, { user: null }));

    expect(band.label).toBe(UNASSIGNED_ASSIGNEE_LABEL);
    expect(band.items).toHaveLength(2);
  });
});

describe("fields that are not settable never produce a destination", () => {
  it.each(["harness", "model"])(
    "refuses a clean single-value %s band",
    (field) => {
      const band = onlyBand(
        field,
        rows({ harness: "claude", model: "sonnet" })
      );

      expect(band.value).toBeUndefined();
      expect(band.droppable).toBe(false);
    }
  );

  it("refuses a harness band holding both spellings the label folds together", () => {
    const band = onlyBand(
      "harness",
      rows({ harness: "claude" }, { harness: "Claude" })
    );

    expect(band.items).toHaveLength(2);
    expect(band.value).toBeUndefined();
  });
});

describe("a field this surface does not know fails CLOSED", () => {
  it("gives no canonical value for an unmapped field id", () => {
    expect(
      sessionsGroupCanonicalValue("repo", createSessionTableRowFixture({}))
    ).toBeUndefined();
  });

  it("refuses the bands an unmapped field id builds", () => {
    const band = onlyBand("repo", rows({ repo: "closedloop-ai/symphony" }));

    expect(band.value).toBeUndefined();
    expect(band.droppable).toBe(false);
  });

  it("does not answer for an inherited object key", () => {
    expect(
      sessionsGroupCanonicalValue(
        "constructor",
        createSessionTableRowFixture({})
      )
    ).toBeUndefined();
  });
});

describe("the settable-empty value is one constant, not two", () => {
  it("agrees with the owner sentinel it coincides with", () => {
    expect(GROUP_EMPTY_VALUE).toBe(UNASSIGNED_OWNER_ID);
  });
});

describe("subgroups carry their own value, independent of the parent", () => {
  it("values a subgroup from its OWN field", () => {
    const groups = buildGroups(
      rows({
        status: SESSION_STATUS.ERROR,
        user: { id: "user-abc", name: "Jane Doe" },
      }),
      grouping("owner", "status")
    );

    const parent = groups[0];
    const child = parent?.subgroups?.[0];
    expect(parent?.value).toBeUndefined();
    expect(child?.label).toBe("Failed");
    expect(child?.value).toBe(SESSION_STATUS.ERROR);
  });

  it("refuses a read-only subgroup while the status parent stays droppable", () => {
    const groups = buildGroups(
      rows({
        status: SESSION_STATUS.ERROR,
        user: { id: "user-abc", name: "Jane Doe" },
      }),
      grouping("status", "owner")
    );

    expect(groups[0]?.droppable).toBe(true);
    expect(groups[0]?.subgroups?.[0]?.droppable).toBe(false);
  });
});

describe("sessionsCustomFieldGroupContribution", () => {
  it("carries the enum OPTION ID, not the label the band renders", () => {
    const contribution = sessionsCustomFieldGroupContribution(
      enumController(),
      column(ENUM_FIELD.id),
      "session-1"
    );

    expect(contribution.key).toBe("In progress");
    expect(contribution.value).toBe("opt-in-progress");
    expect(contribution.value).not.toBe(contribution.key);
  });

  it("separates an absent enum value as settable-empty, not unmappable", () => {
    const contribution = sessionsCustomFieldGroupContribution(
      enumController(),
      column(ENUM_FIELD.id),
      "session-without-value"
    );

    expect(contribution.key).toBe("—");
    expect(contribution.value).toBe(GROUP_EMPTY_VALUE);
    expect(contribution.value).not.toBeUndefined();
  });

  it("refuses an enum band whose LABEL outlived the option it names", () => {
    const contribution = sessionsCustomFieldGroupContribution(
      orphanedEnumController(),
      column(ENUM_FIELD.id),
      "session-1"
    );

    expect(contribution.key).toBe("In progress");
    expect(contribution.value).toBeUndefined();
  });

  it("still admits a CLEARED enum row, which carries no label to outlive", () => {
    const contribution = sessionsCustomFieldGroupContribution(
      clearedEnumController(),
      column(ENUM_FIELD.id),
      "session-1"
    );

    expect(contribution.key).toBe("—");
    expect(contribution.value).toBe(GROUP_EMPTY_VALUE);
    expect(contribution.value).not.toBeUndefined();
  });

  it("yields no value for a type the capability table refuses to group", () => {
    const contribution = sessionsCustomFieldGroupContribution(
      dateController(),
      column(DATE_FIELD.id),
      "session-1"
    );

    expect(contribution.key).toBe("Feb 1, 2026");
    expect(contribution.value).toBeUndefined();
  });

  it("yields no value for a column that names no field at all", () => {
    const contribution = sessionsCustomFieldGroupContribution(
      enumController(),
      column("field-that-does-not-exist"),
      "session-1"
    );

    expect(contribution.key).toBe("—");
    expect(contribution.value).toBeUndefined();
  });

  it("carries the reference TARGET ID, not the label the band renders", () => {
    const contribution = sessionsCustomFieldGroupContribution(
      referenceController(),
      column(REF_FIELD.id),
      "session-1"
    );

    expect(contribution.key).toBe("Ship the thing");
    expect(contribution.value).toBe("art-1");
    expect(contribution.value).not.toBe(contribution.key);
  });

  it("refuses a reference value with multiple targets as corrupt", () => {
    const contribution = sessionsCustomFieldGroupContribution(
      multiReferenceController(),
      column(REF_FIELD.id),
      "session-1"
    );

    expect(contribution.value).toBeUndefined();
  });
});

describe("resolveCustomFieldGroups is the production path to that derivation", () => {
  const CUSTOM_FIELD_ROW = rows({ id: "session-1" });

  it("bands a custom-field column with the canonical value, not the label", () => {
    const groups = resolveCustomFieldGroups(
      true,
      CUSTOM_FIELD_ROW,
      grouping(column(ENUM_FIELD.id)),
      enumController()
    );

    expect(groups).toHaveLength(1);
    expect(groups?.[0]?.label).toBe("In progress");
    expect(groups?.[0]?.value).toBe("opt-in-progress");
    expect(groups?.[0]?.value).not.toBe(groups?.[0]?.label);
  });

  it("leaves the band unwritable when the surface has no custom-field controller", () => {
    const groups = resolveCustomFieldGroups(
      true,
      CUSTOM_FIELD_ROW,
      grouping(column(ENUM_FIELD.id)),
      undefined
    );

    expect(groups).toHaveLength(1);
    expect(groups?.[0]?.value).toBeUndefined();
    expect(groups?.[0]?.droppable).toBe(false);
  });
});

function column(fieldId: string): string {
  return `${SESSIONS_CUSTOM_FIELD_COLUMN_PREFIX}${fieldId}`;
}

function customField(
  id: string,
  fieldType: CustomFieldWithOptions["fieldType"]
): CustomFieldWithOptions {
  return {
    createdAt: new Date("2026-08-25T12:00:00.000Z"),
    createdById: "user-1",
    currencyCode: null,
    customLabel: null,
    customLabelPosition: null,
    description: null,
    entityTypes: [CustomFieldEntityType.Session],
    enumOptions: [],
    fieldType,
    id,
    isGlobalToOrg: false,
    isSearchable: true,
    isSortable: true,
    name: id,
    numberFormat: NumberFormat.None,
    organizationId: "org-1",
    precision: null,
    referenceTargetSources: [],
    showInTable: true,
    updatedAt: new Date("2026-08-25T12:00:00.000Z"),
  };
}

function customFieldValue(
  field: CustomFieldWithOptions,
  entityId: string,
  displayValue: string
): CustomFieldValueDetail {
  return {
    customFieldId: field.id,
    dateValue: null,
    displayValue,
    entityId,
    enumValue: null,
    fieldType: field.fieldType,
    id: `${field.id}-${entityId}`,
    multiEnumValues: [],
    name: field.name,
    numberValue: null,
    peopleValues: [],
    referenceValues: [],
    showInTable: true,
    textValue: null,
  };
}

const ENUM_FIELD = customField("stage", CustomFieldType.Enum);
const DATE_FIELD = customField("due", CustomFieldType.Date);

function enumController(): SessionsCustomFieldsController {
  return {
    fields: [ENUM_FIELD],
    valuesBySessionId: new Map([
      [
        "session-1",
        [
          {
            ...customFieldValue(ENUM_FIELD, "session-1", "In progress"),
            enumValue: {
              color: "blue",
              customFieldId: ENUM_FIELD.id,
              enabled: true,
              id: "opt-in-progress",
              name: "In progress",
              sortOrder: 0,
            },
          },
        ],
      ],
      ["session-without-value", []],
    ]),
  };
}

function orphanedEnumController(): SessionsCustomFieldsController {
  return {
    fields: [ENUM_FIELD],
    valuesBySessionId: new Map([
      ["session-1", [customFieldValue(ENUM_FIELD, "session-1", "In progress")]],
    ]),
  };
}

function clearedEnumController(): SessionsCustomFieldsController {
  return {
    fields: [ENUM_FIELD],
    valuesBySessionId: new Map([
      ["session-1", [customFieldValue(ENUM_FIELD, "session-1", "")]],
    ]),
  };
}

function dateController(): SessionsCustomFieldsController {
  return {
    fields: [DATE_FIELD],
    valuesBySessionId: new Map([
      [
        "session-1",
        [
          {
            ...customFieldValue(DATE_FIELD, "session-1", "Feb 1, 2026"),
            dateValue: new Date("2026-02-01T00:00:00.000Z"),
          },
        ],
      ],
    ]),
  };
}

const REF_FIELD = customField("sprint", CustomFieldType.Reference);

function referenceController(): SessionsCustomFieldsController {
  return {
    fields: [REF_FIELD],
    valuesBySessionId: new Map([
      [
        "session-1",
        [
          {
            ...customFieldValue(REF_FIELD, "session-1", "Ship the thing"),
            referenceValues: [
              {
                id: "art-1",
                name: "Ship the thing",
                slug: null,
                artifactType: "DOCUMENT" as const,
                subtype: null,
                status: "OPEN",
              },
            ],
          },
        ],
      ],
    ]),
  };
}

function multiReferenceController(): SessionsCustomFieldsController {
  return {
    fields: [REF_FIELD],
    valuesBySessionId: new Map([
      [
        "session-1",
        [
          {
            ...customFieldValue(REF_FIELD, "session-1", "Ship + Land"),
            referenceValues: [
              {
                id: "art-1",
                name: "Ship the thing",
                slug: null,
                artifactType: "DOCUMENT" as const,
                subtype: null,
                status: "OPEN",
              },
              {
                id: "art-2",
                name: "Land the thing",
                slug: null,
                artifactType: "DOCUMENT" as const,
                subtype: null,
                status: "OPEN",
              },
            ],
          },
        ],
      ],
    ]),
  };
}

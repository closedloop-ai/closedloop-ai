import { describe, expect, it } from "vitest";
import { CustomFieldType } from "../custom-field.js";
import {
  CUSTOM_FIELD_CARDINALITY,
  type CustomFieldCapabilities,
  CustomFieldCardinality,
  CustomFieldFilterFacet,
  CustomFieldFilterSupport,
  GROUP_EMPTY_VALUE,
  GroupEmptyBand,
  isCustomFieldSortAdmitted,
  isCustomFieldTypeGroupable,
  isCustomFieldTypeSortable,
  resolveCustomFieldCapabilities,
  resolveCustomFieldFilterSupport,
  resolveServedCustomFieldFilterOperators,
  SUPPORTED_CUSTOM_FIELD_FILTER_OPERATORS,
} from "../custom-field-capabilities.js";
import { CustomFieldFilterOperator } from "../custom-field-list-query.js";

const EXPECTED_CAPABILITIES: Record<CustomFieldType, CustomFieldCapabilities> =
  {
    [CustomFieldType.Text]: {
      sortable: true,
      groupable: false,
      emptyBand: GroupEmptyBand.Undetermined,
      filter: CustomFieldFilterFacet.None,
    },
    [CustomFieldType.Number]: {
      sortable: true,
      groupable: false,
      emptyBand: GroupEmptyBand.Undetermined,
      filter: CustomFieldFilterFacet.Range,
    },
    [CustomFieldType.Enum]: {
      sortable: true,
      groupable: true,
      emptyBand: GroupEmptyBand.Settable,
      filter: CustomFieldFilterFacet.Options,
    },
    [CustomFieldType.MultiEnum]: {
      sortable: true,
      groupable: false,
      emptyBand: GroupEmptyBand.Undetermined,
      filter: CustomFieldFilterFacet.Options,
    },
    [CustomFieldType.Date]: {
      sortable: true,
      groupable: false,
      emptyBand: GroupEmptyBand.Undetermined,
      filter: CustomFieldFilterFacet.Range,
    },
    [CustomFieldType.People]: {
      sortable: true,
      groupable: false,
      emptyBand: GroupEmptyBand.Undetermined,
      filter: CustomFieldFilterFacet.Options,
    },
    [CustomFieldType.Reference]: {
      sortable: false,
      groupable: true,
      emptyBand: GroupEmptyBand.Settable,
      filter: CustomFieldFilterFacet.Options,
    },
    [CustomFieldType.ReferenceMulti]: {
      sortable: false,
      groupable: false,
      emptyBand: GroupEmptyBand.Undetermined,
      filter: CustomFieldFilterFacet.Options,
    },
  };

const ALL_FIELD_TYPES = Object.values(CustomFieldType);

describe("CUSTOM_FIELD_CAPABILITIES", () => {
  it.each(ALL_FIELD_TYPES)(
    "gives %s exactly its decided capabilities",
    (fieldType) => {
      expect(resolveCustomFieldCapabilities(fieldType)).toEqual(
        EXPECTED_CAPABILITIES[fieldType]
      );
    }
  );

  it("keeps grouping to the types whose values partition the rows", () => {
    expect(ALL_FIELD_TYPES.filter(isCustomFieldTypeGroupable)).toEqual([
      CustomFieldType.Enum,
      CustomFieldType.Reference,
    ]);
  });

  const MULTI_VALUED_FIELD_TYPES = [
    CustomFieldType.MultiEnum,
    CustomFieldType.People,
    CustomFieldType.ReferenceMulti,
  ];

  it.each(MULTI_VALUED_FIELD_TYPES)(
    "refuses to group %s, whose row can belong to two groups at once",
    (fieldType) => {
      expect(isCustomFieldTypeGroupable(fieldType)).toBe(false);
    }
  );

  it("states each type's cardinality from its storage, not its name", () => {
    expect(CUSTOM_FIELD_CARDINALITY[CustomFieldType.People]).toBe(
      CustomFieldCardinality.Multi
    );
    expect(CUSTOM_FIELD_CARDINALITY[CustomFieldType.Reference]).toBe(
      CustomFieldCardinality.Single
    );
    expect(CUSTOM_FIELD_CARDINALITY[CustomFieldType.Enum]).toBe(
      CustomFieldCardinality.Single
    );
  });

  it("refuses ordering only for the types with no value to order by", () => {
    expect(ALL_FIELD_TYPES.filter(isCustomFieldTypeSortable)).toEqual([
      CustomFieldType.Text,
      CustomFieldType.Number,
      CustomFieldType.Enum,
      CustomFieldType.MultiEnum,
      CustomFieldType.Date,
      CustomFieldType.People,
    ]);
    expect(
      ALL_FIELD_TYPES.filter((t) => !isCustomFieldTypeSortable(t))
    ).toEqual([CustomFieldType.Reference, CustomFieldType.ReferenceMulti]);
  });
});

describe("the Range facet against the operators that can express it", () => {
  it("has no bounded operator yet, so no range control may be built", () => {
    expect(Object.values(CustomFieldFilterOperator)).toEqual([
      CustomFieldFilterOperator.IsAnyOf,
      CustomFieldFilterOperator.IsEmpty,
      CustomFieldFilterOperator.IsNotEmpty,
    ]);
  });
});

describe("isCustomFieldSortAdmitted", () => {
  it.each([
    { fieldType: CustomFieldType.Number, isSortable: true, admitted: true },
    { fieldType: CustomFieldType.Number, isSortable: false, admitted: false },
    { fieldType: CustomFieldType.Reference, isSortable: true, admitted: false },
    {
      fieldType: CustomFieldType.Reference,
      isSortable: false,
      admitted: false,
    },
  ])(
    "admits $fieldType with isSortable=$isSortable -> $admitted",
    ({ fieldType, isSortable, admitted }) => {
      expect(isCustomFieldSortAdmitted(fieldType, isSortable)).toBe(admitted);
    }
  );

  it("denies a field type this build does not know even when the flag is set", () => {
    expect(isCustomFieldSortAdmitted("QUANTUM_FLUX", true)).toBe(false);
  });
});

describe("resolveCustomFieldCapabilities", () => {
  it("denies everything for a field type this build does not know", () => {
    expect(resolveCustomFieldCapabilities("QUANTUM_FLUX")).toEqual({
      sortable: false,
      groupable: false,
      emptyBand: GroupEmptyBand.Undetermined,
      filter: CustomFieldFilterFacet.None,
    });
  });

  it("does not answer for an inherited object key", () => {
    expect(resolveCustomFieldCapabilities("constructor")).toEqual({
      sortable: false,
      groupable: false,
      emptyBand: GroupEmptyBand.Undetermined,
      filter: CustomFieldFilterFacet.None,
    });
    expect(isCustomFieldTypeSortable("__proto__")).toBe(false);
  });

  it("still admits a known type, so the guard is not a blanket denial", () => {
    expect(isCustomFieldTypeSortable(CustomFieldType.Number)).toBe(true);
    expect(isCustomFieldTypeGroupable(CustomFieldType.Enum)).toBe(true);
  });
});

describe("the empty-band meaning each field type declares", () => {
  it("lets a drop clear an ENUM, the one single-valued type that groups", () => {
    expect(resolveCustomFieldCapabilities(CustomFieldType.Enum).emptyBand).toBe(
      GroupEmptyBand.Settable
    );
  });

  it("lets a drop clear a REFERENCE", () => {
    expect(
      resolveCustomFieldCapabilities(CustomFieldType.Reference).emptyBand
    ).toBe(GroupEmptyBand.Settable);
  });

  it("refuses the empty band of every type that cannot be grouped", () => {
    const refused = ALL_FIELD_TYPES.filter(
      (fieldType) =>
        resolveCustomFieldCapabilities(fieldType).emptyBand ===
        GroupEmptyBand.Undetermined
    );

    expect(refused).toEqual([
      CustomFieldType.Text,
      CustomFieldType.Number,
      CustomFieldType.MultiEnum,
      CustomFieldType.Date,
      CustomFieldType.People,
      CustomFieldType.ReferenceMulti,
    ]);
  });

  it("refuses the empty band of a field type this build does not know", () => {
    expect(resolveCustomFieldCapabilities("QUANTUM_FLUX").emptyBand).toBe(
      GroupEmptyBand.Undetermined
    );
  });

  it("carries a settable empty value that is PRESENT, not absent", () => {
    expect(GROUP_EMPTY_VALUE).toBeDefined();
    expect(GROUP_EMPTY_VALUE).toBe("");
  });
});

const EXPECTED_SUPPORTED_OPERATORS = ["isAnyOf", "isEmpty", "isNotEmpty"];

describe("resolveCustomFieldFilterSupport", () => {
  it("declares exactly the operators this build serves", () => {
    expect([...SUPPORTED_CUSTOM_FIELD_FILTER_OPERATORS].sort()).toEqual(
      [...EXPECTED_SUPPORTED_OPERATORS].sort()
    );
  });

  it("serves every declared operator, on a facet-bearing type and on one with no facet", () => {
    for (const fieldType of [CustomFieldType.Enum, CustomFieldType.Text]) {
      for (const operator of EXPECTED_SUPPORTED_OPERATORS) {
        expect(resolveCustomFieldFilterSupport(fieldType, operator)).toBe(
          CustomFieldFilterSupport.Supported
        );
      }
    }
  });

  it("names an operator a newer client sent that this build cannot serve", () => {
    expect(
      resolveCustomFieldFilterSupport(CustomFieldType.Number, "isBetween")
    ).toBe(CustomFieldFilterSupport.UnsupportedOperator);
  });

  it("refuses a prototype key rather than reading it as a supported operator", () => {
    for (const key of ["constructor", "__proto__", "toString"]) {
      expect(resolveCustomFieldFilterSupport(CustomFieldType.Enum, key)).toBe(
        CustomFieldFilterSupport.UnsupportedOperator
      );
    }
  });

  it("names the field type when a rolling deploy stored one this build has no row for", () => {
    expect(resolveCustomFieldFilterSupport("DURATION", "isAnyOf")).toBe(
      CustomFieldFilterSupport.UnsupportedFieldType
    );
  });

  it("reports the unknown field type ahead of the unknown operator", () => {
    expect(resolveCustomFieldFilterSupport("DURATION", "isBetween")).toBe(
      CustomFieldFilterSupport.UnsupportedFieldType
    );
  });
});

describe("resolveServedCustomFieldFilterOperators", () => {
  it("publishes every served operator for a known type, and none for a type this build has no row for", () => {
    for (const fieldType of [CustomFieldType.Enum, CustomFieldType.Text]) {
      expect(
        [...resolveServedCustomFieldFilterOperators(fieldType)].sort()
      ).toEqual([...EXPECTED_SUPPORTED_OPERATORS].sort());
    }
    expect(resolveServedCustomFieldFilterOperators("DURATION")).toEqual([]);
  });
});

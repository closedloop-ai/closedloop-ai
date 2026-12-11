import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { isCustomFieldTypeSortable } from "@repo/api/src/types/custom-field-capabilities";
import {
  type CustomFieldFilter,
  CustomFieldFilterOperator,
  CustomFieldQueryRejection,
} from "@repo/api/src/types/custom-field-list-query";
import { describe, expect, it } from "vitest";
import {
  buildCustomFieldFacetPredicate,
  buildCustomFieldPresencePredicate,
  buildCustomFieldValuePredicate,
  CustomFieldSortSource,
  resolveCustomFieldSortSource,
  sortSourceCarriesEmptyString,
} from "./custom-field-list-query";

const ALL_FIELD_TYPES = Object.values(CustomFieldType);

const REFERENCE_FIELD_TYPES: CustomFieldType[] = [
  CustomFieldType.Reference,
  CustomFieldType.ReferenceMulti,
];

const TARGET_ARTIFACT_ID = "0192f3a4-5b6c-7d8e-9f01-23456789abcd";

const EXPECTED_SORTABILITY_BY_FIELD_TYPE: Record<CustomFieldType, boolean> = {
  [CustomFieldType.Text]: true,
  [CustomFieldType.Number]: true,
  [CustomFieldType.Date]: true,
  [CustomFieldType.Enum]: true,
  [CustomFieldType.MultiEnum]: true,
  [CustomFieldType.People]: true,
  [CustomFieldType.Reference]: false,
  [CustomFieldType.ReferenceMulti]: false,
};

describe("resolveCustomFieldSortSource", () => {
  it("sorts ENUM by the option's declared order, never by the option id", () => {
    expect(resolveCustomFieldSortSource(CustomFieldType.Enum)).toBe(
      CustomFieldSortSource.EnumOptionSortOrder
    );
  });

  it("sorts NUMBER numerically rather than as text", () => {
    expect(resolveCustomFieldSortSource(CustomFieldType.Number)).toBe(
      CustomFieldSortSource.NumberValue
    );
  });

  it("maps every field type to its exact sort source", () => {
    expect(
      Object.fromEntries(
        ALL_FIELD_TYPES.map((fieldType) => [
          fieldType,
          resolveCustomFieldSortSource(fieldType),
        ])
      )
    ).toEqual({
      [CustomFieldType.Text]: CustomFieldSortSource.TextValue,
      [CustomFieldType.Number]: CustomFieldSortSource.NumberValue,
      [CustomFieldType.Date]: CustomFieldSortSource.DateValue,
      [CustomFieldType.Enum]: CustomFieldSortSource.EnumOptionSortOrder,
      [CustomFieldType.MultiEnum]: CustomFieldSortSource.DisplayValue,
      [CustomFieldType.People]: CustomFieldSortSource.DisplayValue,
      [CustomFieldType.Reference]: null,
      [CustomFieldType.ReferenceMulti]: null,
    });
  });

  it("refuses to sort the reference types on display_value", () => {
    for (const fieldType of REFERENCE_FIELD_TYPES) {
      expect(resolveCustomFieldSortSource(fieldType)).not.toBe(
        CustomFieldSortSource.DisplayValue
      );
      expect(resolveCustomFieldSortSource(fieldType)).toBeNull();
      expect(isCustomFieldTypeSortable(fieldType)).toBe(false);
    }
  });

  it("matches the independently-declared sortability of every type", () => {
    for (const fieldType of ALL_FIELD_TYPES) {
      expect(isCustomFieldTypeSortable(fieldType)).toBe(
        EXPECTED_SORTABILITY_BY_FIELD_TYPE[fieldType]
      );
    }
  });

  it("gives every type the shared table admits a column to actually order by", () => {
    for (const fieldType of ALL_FIELD_TYPES) {
      expect({
        fieldType,
        admitted: isCustomFieldTypeSortable(fieldType),
      }).toEqual({
        fieldType,
        admitted: resolveCustomFieldSortSource(fieldType) !== null,
      });
    }
  });
});

describe("buildCustomFieldPresencePredicate", () => {
  it("treats an empty string as empty for TEXT", () => {
    expect(buildCustomFieldPresencePredicate(CustomFieldType.Text)).toEqual({
      AND: [{ textValue: { not: null } }, { textValue: { not: "" } }],
    });
  });

  it("tests array emptiness, not NULL, for the set-valued types", () => {
    expect(
      buildCustomFieldPresencePredicate(CustomFieldType.MultiEnum)
    ).toEqual({ multiEnumValueIds: { isEmpty: false } });
    expect(buildCustomFieldPresencePredicate(CustomFieldType.People)).toEqual({
      peopleValueIds: { isEmpty: false },
    });
  });

  it("pivots to the exact column for every field type", () => {
    expect(
      Object.fromEntries(
        ALL_FIELD_TYPES.map((fieldType) => [
          fieldType,
          buildCustomFieldPresencePredicate(fieldType),
        ])
      )
    ).toEqual({
      [CustomFieldType.Text]: {
        AND: [{ textValue: { not: null } }, { textValue: { not: "" } }],
      },
      [CustomFieldType.Number]: { numberValue: { not: null } },
      [CustomFieldType.Date]: { dateValue: { not: null } },
      [CustomFieldType.Enum]: { enumValueId: { not: null } },
      [CustomFieldType.MultiEnum]: { multiEnumValueIds: { isEmpty: false } },
      [CustomFieldType.People]: { peopleValueIds: { isEmpty: false } },
      [CustomFieldType.Reference]: { references: { some: {} } },
      [CustomFieldType.ReferenceMulti]: { references: { some: {} } },
    });
  });

  it("asks the reference relation, never a value column", () => {
    for (const fieldType of REFERENCE_FIELD_TYPES) {
      const predicate = buildCustomFieldPresencePredicate(fieldType);
      expect(predicate).toEqual({ references: { some: {} } });
      expect(predicate).not.toHaveProperty("displayValue");
    }
  });
});

describe("buildCustomFieldValuePredicate", () => {
  it("refuses a NUMBER operand that is not a number", () => {
    const result = buildCustomFieldValuePredicate(CustomFieldType.Number, [
      "12",
      "not-a-number",
    ]);
    expect(result).toEqual({
      ok: false,
      error: CustomFieldQueryRejection.InvalidFilterValue,
    });
  });

  it.each(["", "   "])(
    "refuses a blank NUMBER operand (%j) instead of coercing it to 0",
    (blank) => {
      expect(
        buildCustomFieldValuePredicate(CustomFieldType.Number, [blank])
      ).toEqual({
        ok: false,
        error: CustomFieldQueryRejection.InvalidFilterValue,
      });
    }
  );

  it("refuses a DATE operand that is not a date", () => {
    const result = buildCustomFieldValuePredicate(CustomFieldType.Date, [
      "nonsense",
    ]);
    expect(result).toEqual({
      ok: false,
      error: CustomFieldQueryRejection.InvalidFilterValue,
    });
  });

  it.each([
    ["year 0", "0000-01-01"],
    ["an expanded year", "+012000-01-01"],
    ["an offset that carries it past 9999", "9999-12-31T23:00:00-15:00"],
  ])(
    "refuses a DATE operand the date_value cast cannot read: %s",
    (_, value) => {
      expect(
        buildCustomFieldValuePredicate(CustomFieldType.Date, [
          "2026-01-01",
          value,
        ])
      ).toEqual({
        ok: false,
        error: CustomFieldQueryRejection.InvalidFilterValue,
      });
    }
  );

  it.each([
    ["a non-ISO date Date.parse reads", "Jan 1 2026"],
    ["an impossible calendar date Date rolls forward", "2026-02-30"],
  ])("keeps the legacy read's parse of a DATE operand: %s", (_, value) => {
    expect(
      buildCustomFieldValuePredicate(CustomFieldType.Date, [value])
    ).toEqual({
      ok: true,
      value: { dateValue: { in: [new Date(value)] } },
    });
  });

  it("parses NUMBER operands off the query string into numbers", () => {
    const result = buildCustomFieldValuePredicate(CustomFieldType.Number, [
      "3",
      "4.5",
    ]);
    expect(result).toEqual({
      ok: true,
      value: { numberValue: { in: [3, 4.5] } },
    });
  });

  it("refuses an ENUM operand that is not a UUID", () => {
    expect(
      buildCustomFieldValuePredicate(CustomFieldType.Enum, ["not-a-uuid"])
    ).toEqual({
      ok: false,
      error: CustomFieldQueryRejection.InvalidFilterValue,
    });
  });

  it("accepts a well-formed ENUM operand", () => {
    expect(
      buildCustomFieldValuePredicate(CustomFieldType.Enum, [
        "01a01f65-03da-76c8-bdd7-68dfcba44b51",
      ])
    ).toEqual({
      ok: true,
      value: { enumValueId: { in: ["01a01f65-03da-76c8-bdd7-68dfcba44b51"] } },
    });
  });

  it("matches set-valued fields on overlap so any selected option counts", () => {
    const result = buildCustomFieldValuePredicate(CustomFieldType.MultiEnum, [
      "a",
      "b",
    ]);
    expect(result).toEqual({
      ok: true,
      value: { multiEnumValueIds: { hasSome: ["a", "b"] } },
    });
  });

  it("matches the reference types on their target artifact ids", () => {
    for (const fieldType of REFERENCE_FIELD_TYPES) {
      expect(
        buildCustomFieldValuePredicate(fieldType, [TARGET_ARTIFACT_ID])
      ).toEqual({
        ok: true,
        value: {
          references: {
            some: { targetArtifactId: { in: [TARGET_ARTIFACT_ID] } },
          },
        },
      });
    }
  });

  it("refuses a reference operand that is not a UUID", () => {
    for (const fieldType of REFERENCE_FIELD_TYPES) {
      expect(
        buildCustomFieldValuePredicate(fieldType, ["not-an-artifact-id"])
      ).toEqual({
        ok: false,
        error: CustomFieldQueryRejection.InvalidFilterValue,
      });
    }
  });
});

describe("buildCustomFieldFacetPredicate", () => {
  it("refuses isAnyOf with no operands rather than matching everything", () => {
    const filter: CustomFieldFilter = {
      fieldId: "f",
      operator: CustomFieldFilterOperator.IsAnyOf,
      values: [],
    };
    expect(
      buildCustomFieldFacetPredicate(CustomFieldType.Text, filter)
    ).toEqual({
      ok: false,
      error: CustomFieldQueryRejection.MissingFilterValues,
    });
  });

  it("resolves isEmpty through the PRESENCE predicate, not its negation", () => {
    const filter: CustomFieldFilter = {
      fieldId: "f",
      operator: CustomFieldFilterOperator.IsEmpty,
    };
    expect(
      buildCustomFieldFacetPredicate(CustomFieldType.Enum, filter)
    ).toEqual({ ok: true, value: { enumValueId: { not: null } } });
  });
});

describe("sortSourceCarriesEmptyString", () => {
  it("claims exactly the string-valued sources", () => {
    expect(sortSourceCarriesEmptyString(CustomFieldSortSource.TextValue)).toBe(
      true
    );
    expect(
      sortSourceCarriesEmptyString(CustomFieldSortSource.DisplayValue)
    ).toBe(true);
  });

  it("leaves the non-string sources alone", () => {
    expect(
      sortSourceCarriesEmptyString(CustomFieldSortSource.NumberValue)
    ).toBe(false);
    expect(sortSourceCarriesEmptyString(CustomFieldSortSource.DateValue)).toBe(
      false
    );
    expect(
      sortSourceCarriesEmptyString(CustomFieldSortSource.EnumOptionSortOrder)
    ).toBe(false);
  });

  it("covers every field type's source, so a new type cannot slip through", () => {
    for (const fieldType of ALL_FIELD_TYPES) {
      const source = resolveCustomFieldSortSource(fieldType);
      if (source === null) {
        expect(isCustomFieldTypeSortable(fieldType)).toBe(false);
        continue;
      }
      expect(typeof sortSourceCarriesEmptyString(source)).toBe("boolean");
    }
    expect(
      sortSourceCarriesEmptyString(CustomFieldSortSource.DisplayValue)
    ).toBe(true);
    expect(resolveCustomFieldSortSource(CustomFieldType.MultiEnum)).toBe(
      CustomFieldSortSource.DisplayValue
    );
    expect(resolveCustomFieldSortSource(CustomFieldType.People)).toBe(
      CustomFieldSortSource.DisplayValue
    );
  });
});

describe("buildCustomFieldFacetPredicate — version-skewed input", () => {
  const UNKNOWN_FIELD_TYPE = "DURATION" as CustomFieldType;

  it("refuses an emptiness facet on an unknown field type instead of matching every row", () => {
    const result = buildCustomFieldFacetPredicate(UNKNOWN_FIELD_TYPE, {
      fieldId: "f",
      operator: CustomFieldFilterOperator.IsNotEmpty,
    });

    expect(result.ok).toBe(false);
    expect(result.ok ? null : result.error).toBe(
      CustomFieldQueryRejection.UnsupportedFieldType
    );
  });

  it("refuses a value facet on an unknown field type instead of throwing", () => {
    const result = buildCustomFieldFacetPredicate(UNKNOWN_FIELD_TYPE, {
      fieldId: "f",
      operator: CustomFieldFilterOperator.IsAnyOf,
      values: ["90"],
    });

    expect(result.ok).toBe(false);
    expect(result.ok ? null : result.error).toBe(
      CustomFieldQueryRejection.UnsupportedFieldType
    );
  });

  it("refuses an operator this build does not serve instead of reading it as isNotEmpty", () => {
    const result = buildCustomFieldFacetPredicate(CustomFieldType.Number, {
      fieldId: "f",
      operator: "isBetween" as CustomFieldFilter["operator"],
      values: ["1", "10"],
    });

    expect(result.ok).toBe(false);
    expect(result.ok ? null : result.error).toBe(
      CustomFieldQueryRejection.UnsupportedOperator
    );
  });

  it("still serves every operator this build declares, on two field types", () => {
    for (const fieldType of [CustomFieldType.Number, CustomFieldType.Text]) {
      for (const operator of Object.values(CustomFieldFilterOperator)) {
        const result = buildCustomFieldFacetPredicate(fieldType, {
          fieldId: "f",
          operator,
          values:
            operator === CustomFieldFilterOperator.IsAnyOf ? ["7"] : undefined,
        });

        expect(result.ok).toBe(true);
      }
    }
  });
});

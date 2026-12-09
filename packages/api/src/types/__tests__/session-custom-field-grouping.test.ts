import { describe, expect, it } from "vitest";
import { CustomFieldType } from "../custom-field.js";
import {
  SessionCustomFieldGroupSource,
  sessionCustomFieldGroupSource,
} from "../session-custom-field-grouping.js";

describe("sessionCustomFieldGroupSource", () => {
  it("groups ENUM and REFERENCE by capability, DATE and PEOPLE by display value, and no other type", () => {
    const sources = Object.fromEntries(
      Object.values(CustomFieldType).map((fieldType) => [
        fieldType,
        sessionCustomFieldGroupSource(fieldType),
      ])
    );

    expect(sources).toEqual({
      [CustomFieldType.Text]: undefined,
      [CustomFieldType.Number]: undefined,
      [CustomFieldType.Enum]: SessionCustomFieldGroupSource.Capability,
      [CustomFieldType.MultiEnum]: undefined,
      [CustomFieldType.Date]: SessionCustomFieldGroupSource.DisplayValue,
      [CustomFieldType.People]: SessionCustomFieldGroupSource.DisplayValue,
      [CustomFieldType.Reference]: SessionCustomFieldGroupSource.Capability,
      [CustomFieldType.ReferenceMulti]: undefined,
    });
  });

  it("does not group an unknown or prototype-named type", () => {
    expect(sessionCustomFieldGroupSource("FUTURE_TYPE")).toBeUndefined();
    expect(sessionCustomFieldGroupSource("__proto__")).toBeUndefined();
    expect(sessionCustomFieldGroupSource("constructor")).toBeUndefined();
  });
});

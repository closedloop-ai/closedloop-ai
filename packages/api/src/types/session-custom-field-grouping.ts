import { CustomFieldType } from "./custom-field.ts";
import { resolveCustomFieldCapabilities } from "./custom-field-capabilities.ts";

export const SessionCustomFieldGroupSource = {
  Capability: "capability",
  DisplayValue: "displayValue",
} as const;
export type SessionCustomFieldGroupSource =
  (typeof SessionCustomFieldGroupSource)[keyof typeof SessionCustomFieldGroupSource];

export function sessionCustomFieldGroupSource(
  fieldType: string
): SessionCustomFieldGroupSource | undefined {
  if (resolveCustomFieldCapabilities(fieldType).groupable) {
    return SessionCustomFieldGroupSource.Capability;
  }
  return DISPLAY_VALUE_GROUPED_BY_TYPE[fieldType] === true
    ? SessionCustomFieldGroupSource.DisplayValue
    : undefined;
}

const SESSION_DISPLAY_VALUE_GROUPED: Readonly<
  Record<CustomFieldType, boolean>
> = {
  [CustomFieldType.Text]: false,
  [CustomFieldType.Number]: false,
  [CustomFieldType.Enum]: false,
  [CustomFieldType.MultiEnum]: false,
  [CustomFieldType.Date]: true,
  [CustomFieldType.People]: true,
  [CustomFieldType.Reference]: false,
  [CustomFieldType.ReferenceMulti]: false,
};

const DISPLAY_VALUE_GROUPED_BY_TYPE: Readonly<
  Partial<Record<string, boolean>>
> = SESSION_DISPLAY_VALUE_GROUPED;

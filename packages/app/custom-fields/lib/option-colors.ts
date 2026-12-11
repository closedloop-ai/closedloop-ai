import { CustomFieldOptionColor as ApiCustomFieldOptionColor } from "@repo/api/src/types/custom-field";
import {
  TABLE_FIELD_OPTION_COLORS,
  type TableFieldOptionColorClass,
} from "@repo/design-system/components/ui/table-add-field-dialog-colors";

export const CustomFieldOptionColor = ApiCustomFieldOptionColor;
export type CustomFieldOptionColor = ApiCustomFieldOptionColor;

export const CUSTOM_FIELD_OPTION_COLOR_CLASSES: Readonly<
  Record<CustomFieldOptionColor, string>
> = {
  [CustomFieldOptionColor.None]: "bg-gray-300",
  [CustomFieldOptionColor.Red]: "bg-red-500",
  [CustomFieldOptionColor.Orange]: "bg-orange-500",
  [CustomFieldOptionColor.Yellow]: "bg-yellow-400",
  [CustomFieldOptionColor.Green]: "bg-green-500",
  [CustomFieldOptionColor.Teal]: "bg-teal-500",
  [CustomFieldOptionColor.Blue]: "bg-blue-500",
  [CustomFieldOptionColor.Purple]: "bg-purple-500",
  [CustomFieldOptionColor.Pink]: "bg-pink-500",
};

const DIALOG_COLOR_CLASS_IDS: Readonly<
  Record<TableFieldOptionColorClass, CustomFieldOptionColor>
> = {
  "bg-success": CustomFieldOptionColor.Green,
  "bg-warning": CustomFieldOptionColor.Yellow,
  "bg-primary": CustomFieldOptionColor.Blue,
};

export function isCustomFieldOptionColor(
  value: string
): value is CustomFieldOptionColor {
  return (Object.values(CustomFieldOptionColor) as string[]).includes(value);
}

export function customFieldOptionColorFromDialogClass(
  colorClass: string | undefined
): CustomFieldOptionColor | undefined {
  if (colorClass === undefined) {
    return;
  }
  const known = (TABLE_FIELD_OPTION_COLORS as readonly string[]).includes(
    colorClass
  );
  return known
    ? DIALOG_COLOR_CLASS_IDS[colorClass as TableFieldOptionColorClass]
    : undefined;
}

export function resolveCustomFieldOptionColor(
  stored: string | null | undefined
): CustomFieldOptionColor {
  if (!stored) {
    return CustomFieldOptionColor.None;
  }
  if (isCustomFieldOptionColor(stored)) {
    return stored;
  }
  return (
    customFieldOptionColorFromDialogClass(stored) ?? CustomFieldOptionColor.None
  );
}

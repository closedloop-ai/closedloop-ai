import type { ReactNode } from "react";

export const CreationFieldPlacement = {
  Header: "header",
  Property: "property",
  Overflow: "overflow",
} as const;
export type CreationFieldPlacement =
  (typeof CreationFieldPlacement)[keyof typeof CreationFieldPlacement];

export type CreationFieldOption = {
  value: string;
  label: string;
  icon?: ReactNode;
};

type CreationFieldBase = {
  id: string;
  label: string;
  placement: CreationFieldPlacement;
  required?: boolean;
  readOnly?: boolean;
  icon?: ReactNode;
};

export type CreationChoiceField = CreationFieldBase & {
  kind: "choice";
  searchLabel: string;
  options: readonly CreationFieldOption[];
  multiple?: boolean;
  closeOnSelect?: boolean;
  clearable?: boolean;
  emptyLabel?: string;
  formatSelection?: (selected: readonly CreationFieldOption[]) => string;
  onIntent?: () => void;
  isLoading?: boolean;
  numberShortcuts?: boolean;
};

export type CreationInputField = CreationFieldBase & {
  kind: "date" | "number" | "text" | "textarea";
  placeholder?: string;
  inputId?: string;
};

export type CreationCustomField = CreationFieldBase & {
  kind: "custom";
  render: () => ReactNode;
  isFilled?: boolean;
};

export type ArtifactCreationField =
  | CreationChoiceField
  | CreationCustomField
  | CreationInputField;

export type ArtifactCreationSchema = {
  noun: string;
  description: string;
  fields: readonly ArtifactCreationField[];
};

export type CreationFieldValue = string | number | readonly string[] | null;
export type ArtifactCreationFieldValues = Readonly<
  Record<string, CreationFieldValue | undefined>
>;

export function hasCreationValue(
  value: CreationFieldValue | undefined
): boolean {
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return Boolean(String(value ?? "").trim());
}

export function missingRequiredCreationFields(
  schema: ArtifactCreationSchema,
  values: ArtifactCreationFieldValues
): ArtifactCreationField[] {
  return schema.fields.filter((field) => {
    if (!field.required) {
      return false;
    }
    if (field.kind === "custom") {
      return field.isFilled === false;
    }
    return !hasCreationValue(values[field.id]);
  });
}

export function selectedCreationValues(
  value: CreationFieldValue | undefined
): readonly string[] {
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string" && value !== "") {
    return [value];
  }
  return [];
}

export function nextChoiceValue(
  field: Pick<CreationChoiceField, "clearable" | "multiple">,
  current: CreationFieldValue | undefined,
  option: string
): CreationFieldValue {
  const selected = selectedCreationValues(current);
  const active = selected.includes(option);
  if (field.multiple) {
    return active
      ? selected.filter((item) => item !== option)
      : [...selected, option];
  }
  if (active && field.clearable) {
    return null;
  }
  return option;
}

export function creationChoiceLabel(
  field: CreationChoiceField,
  value: CreationFieldValue | undefined
): string {
  const selectedValues = selectedCreationValues(value);
  const selected = selectedValues.flatMap((selectedValue) =>
    field.options.filter((option) => option.value === selectedValue)
  );
  if (selected.length === 0) {
    return field.emptyLabel ?? field.label;
  }
  if (field.multiple) {
    return field.formatSelection
      ? field.formatSelection(selected)
      : `${field.label}: ${selected.length}`;
  }
  return selected[0]?.label ?? field.emptyLabel ?? field.label;
}

export function creationOptionsFromLabels(
  labels: readonly string[]
): CreationFieldOption[] {
  return labels.map((label) => ({ label, value: label }));
}

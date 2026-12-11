"use client";

import {
  type CreationChoiceField,
  type CreationFieldOption,
  CreationFieldPlacement,
  type CreationFieldValue,
} from "./artifact-creation-schema";
import { CreationFieldPill } from "./creation-field-pill";

export const ARTIFACT_TYPE_FIELD_ID = "artifact-type";

export function artifactTypeCreationField({
  options,
  placement = CreationFieldPlacement.Property,
}: Readonly<{
  options: readonly CreationFieldOption[];
  placement?: CreationFieldPlacement;
}>): CreationChoiceField {
  return {
    id: ARTIFACT_TYPE_FIELD_ID,
    kind: "choice",
    label: "Artifact type",
    options,
    placement,
    required: true,
    searchLabel: "Set artifact type…",
  };
}

export function ArtifactTypePicker({
  onChange,
  options,
  value,
}: Readonly<{
  onChange: (value: CreationFieldValue) => void;
  options: readonly CreationFieldOption[];
  value: CreationFieldValue | undefined;
}>) {
  return (
    <CreationFieldPill
      field={artifactTypeCreationField({ options })}
      onChange={onChange}
      value={value}
    />
  );
}

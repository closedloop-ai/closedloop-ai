"use client";

import { Switch } from "@repo/design-system/components/ui/switch";
import { useId } from "react";
import type {
  ArtifactCreationField,
  CreationFieldValue,
} from "./artifact-creation-schema";
import { CreationFieldPill } from "./creation-field-pill";

export function CreationField({
  className,
  field,
  onValueChange,
  showMissing,
  value,
}: Readonly<{
  className?: string;
  field: ArtifactCreationField;
  onValueChange: (fieldId: string, value: CreationFieldValue) => void;
  showMissing?: boolean;
  value: CreationFieldValue | undefined;
}>) {
  if (field.kind === "custom") {
    return <>{field.render()}</>;
  }
  if (field.kind === "choice") {
    return (
      <CreationFieldPill
        className={className}
        field={field}
        onChange={(next) => onValueChange(field.id, next)}
        showMissing={showMissing}
        value={value}
      />
    );
  }
  return null;
}

export function CreateMoreSwitch({
  checked,
  onCheckedChange,
}: Readonly<{
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}>) {
  const id = useId();
  return (
    <>
      <Switch checked={checked} id={id} onCheckedChange={onCheckedChange} />
      <label className="text-muted-foreground text-sm" htmlFor={id}>
        Create more
      </label>
    </>
  );
}

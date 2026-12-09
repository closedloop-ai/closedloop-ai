"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { Input } from "@repo/design-system/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import { Textarea } from "@repo/design-system/components/ui/textarea";
import { MoreHorizontalIcon } from "lucide-react";
import type {
  ArtifactCreationField,
  ArtifactCreationFieldValues,
  CreationFieldValue,
  CreationInputField,
} from "./artifact-creation-schema";
import { CreationFieldPill } from "./creation-field-pill";

export function CreationOverflowFields({
  fields,
  onValueChange,
  showMissing,
  values,
}: Readonly<{
  fields: readonly ArtifactCreationField[];
  onValueChange: (fieldId: string, value: CreationFieldValue) => void;
  showMissing?: boolean;
  values: ArtifactCreationFieldValues;
}>) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          aria-label="More creation fields"
          className="size-8 rounded-md border-input-border bg-input"
          size="icon"
          type="button"
          variant="outline"
        >
          <MoreHorizontalIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-4 p-4">
        <div>
          <p className="font-medium text-sm">Additional fields</p>
          <p className="text-muted-foreground text-xs">
            Fields not shown as quick properties remain available here.
          </p>
        </div>
        {fields.map((field) => (
          <OverflowField
            field={field}
            key={field.id}
            onValueChange={onValueChange}
            showMissing={showMissing}
            value={values[field.id]}
          />
        ))}
      </PopoverContent>
    </Popover>
  );
}

function OverflowField({
  field,
  onValueChange,
  showMissing,
  value,
}: Readonly<{
  field: ArtifactCreationField;
  onValueChange: (fieldId: string, value: CreationFieldValue) => void;
  showMissing?: boolean;
  value: CreationFieldValue | undefined;
}>) {
  if (field.kind === "custom") {
    return <div>{field.render()}</div>;
  }
  if (field.kind === "choice") {
    return (
      <CreationFieldPill
        className="max-w-full"
        field={field}
        onChange={(next) => onValueChange(field.id, next)}
        showMissing={showMissing}
        value={value}
      />
    );
  }
  const id = field.inputId ?? `creation-${field.id}`;
  return (
    <label className="block space-y-1.5" htmlFor={id}>
      <span className="flex items-center gap-2 text-sm">
        {field.icon} {field.label}
        {field.required ? " *" : ""}
      </span>
      <ScalarInput
        field={field}
        id={id}
        onValueChange={onValueChange}
        value={value}
      />
    </label>
  );
}

function ScalarInput({
  field,
  id,
  onValueChange,
  value,
}: Readonly<{
  field: CreationInputField;
  id: string;
  onValueChange: (fieldId: string, value: CreationFieldValue) => void;
  value: CreationFieldValue | undefined;
}>) {
  if (field.kind === "textarea") {
    return (
      <Textarea
        className="max-h-48 min-h-24 resize-none text-sm"
        id={id}
        onChange={(event) => onValueChange(field.id, event.target.value)}
        placeholder={field.placeholder}
        readOnly={field.readOnly}
        value={typeof value === "string" ? value : ""}
      />
    );
  }
  return (
    <Input
      id={id}
      onChange={(event) =>
        onValueChange(field.id, scalarValue(field, event.target.value))
      }
      placeholder={field.placeholder}
      readOnly={field.readOnly}
      type={field.kind}
      value={
        typeof value === "number" || typeof value === "string" ? value : ""
      }
    />
  );
}

function scalarValue(
  field: CreationInputField,
  raw: string
): CreationFieldValue {
  if (field.kind !== "number") {
    return raw;
  }
  return Number(raw);
}

"use client";

import type { Priority } from "@repo/api/src/types/common";
import {
  type CreationCustomField,
  CreationFieldPlacement,
} from "@repo/app/shared/components/artifact-creation/artifact-creation-schema";
import { CREATION_PILL_TRIGGER_CLASS } from "@repo/app/shared/components/artifact-creation/creation-field-pill";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPrioritySurface,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import { ArtifactPriorityEditor } from "./artifact-priority/artifact-priority-editor";

export function creationPriorityField({
  id,
  onChange,
  priority,
}: Readonly<{
  id: string;
  onChange: (priority: Priority | null) => void;
  priority: Priority | null;
}>): CreationCustomField {
  return {
    id,
    kind: "custom",
    label: "Priority",
    placement: CreationFieldPlacement.Property,
    render: () => (
      <ArtifactPriorityEditor
        className={CREATION_PILL_TRIGGER_CLASS}
        numberShortcuts
        onSelect={onChange}
        priority={priority}
        support={ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Artifact]}
        variant={ArtifactPriorityVariant.DetailField}
      />
    ),
  };
}

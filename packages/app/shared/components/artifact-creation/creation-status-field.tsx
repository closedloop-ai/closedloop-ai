"use client";

import {
  ArtifactStatusEditSurface,
  type ArtifactStatusRawValue,
} from "@repo/api/src/types/artifact-status-contract";
import type { DocumentType } from "@repo/api/src/types/document";
import { ArtifactStatusEditor } from "@repo/app/shared/components/artifact-status/artifact-status-editor";
import { documentStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import {
  type CreationCustomField,
  CreationFieldPlacement,
} from "./artifact-creation-schema";
import { CREATION_PILL_TRIGGER_CLASS } from "./creation-field-pill";

const UNCREATED_ARTIFACT_ID = "creation";

export function creationStatusField<S extends ArtifactStatusRawValue>({
  documentType,
  id,
  onChange,
  options,
  status,
}: Readonly<{
  documentType: DocumentType;
  id: string;
  onChange: (status: S) => void;
  options: readonly S[];
  status: S;
}>): CreationCustomField {
  return {
    id,
    kind: "custom",
    label: "Status",
    placement: CreationFieldPlacement.Property,
    render: () => (
      <ArtifactStatusEditor
        capability={{ allowedTargets: options, editable: true }}
        numberShortcuts
        onCommit={(commit) => {
          const next = options.find((option) => option === commit.to);
          if (next) {
            onChange(next);
          }
        }}
        surface={ArtifactStatusEditSurface.Detail}
        triggerClassName={CREATION_PILL_TRIGGER_CLASS}
        variant={ArtifactStatusVariant.Editor}
        view={documentStatusView(UNCREATED_ARTIFACT_ID, documentType, status)}
      />
    ),
  };
}

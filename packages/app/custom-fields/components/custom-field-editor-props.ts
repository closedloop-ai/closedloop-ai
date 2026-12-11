import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { CustomFieldEntityType } from "@repo/api/src/types/custom-field";

export type BaseEditorProps = {
  fieldId: string;
  entityType: CustomFieldEntityType;
  entityId: string;
  surface?: ArtifactStatusEditSurface;
};

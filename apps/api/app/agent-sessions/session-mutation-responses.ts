import {
  AgentSessionPatchField,
  ArtifactRowFieldMutationErrorCode,
} from "@repo/api/src/types/artifact-row-field-edit";
import { forbiddenResponse, notFoundResponse } from "@/lib/route-utils";

export function sessionNotFoundResponse() {
  return notFoundResponse("Agent session", {
    code: ArtifactRowFieldMutationErrorCode.ArtifactsNotFound,
  });
}

export function renameForbiddenResponse() {
  return forbiddenResponse({
    code: ArtifactRowFieldMutationErrorCode.FieldForbidden,
    details: { forbiddenFields: [AgentSessionPatchField.Name] },
  });
}

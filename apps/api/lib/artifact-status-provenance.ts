import "server-only";

import {
  ArtifactStatusEditSurface,
  type ArtifactStatusGroupedEditSurface,
  type ArtifactStatusProvenance,
} from "@repo/api/src/types/artifact-status-contract";
import type { ArtifactEditAuthMethod } from "@/lib/auth/artifact-edit-auth-method";

export type { ArtifactEditAuthMethod } from "@/lib/auth/artifact-edit-auth-method";

export function resolveStatusProvenance(params: {
  surface?: ArtifactStatusEditSurface;
  authMethod: ArtifactEditAuthMethod;
  commitGroupId?: string;
}): ArtifactStatusProvenance | undefined {
  const { surface } = params;
  if (surface === undefined || params.authMethod === "api_key") {
    return;
  }
  if (isGroupedEditSurface(surface)) {
    return {
      surface,
      commitGroupId: params.commitGroupId ?? crypto.randomUUID(),
    };
  }
  return { surface };
}

const IS_GROUPED_EDIT_SURFACE: Readonly<
  Record<ArtifactStatusEditSurface, boolean>
> = Object.freeze({
  [ArtifactStatusEditSurface.Detail]: false,
  [ArtifactStatusEditSurface.InlineCell]: false,
  [ArtifactStatusEditSurface.Board]: true,
  [ArtifactStatusEditSurface.Bulk]: true,
  [ArtifactStatusEditSurface.RowAction]: false,
});

function isGroupedEditSurface(
  surface: ArtifactStatusEditSurface
): surface is ArtifactStatusGroupedEditSurface {
  return IS_GROUPED_EDIT_SURFACE[surface];
}

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { z } from "zod";

export const SINGLE_ARTIFACT_EDIT_SURFACE_ERROR =
  "surface cannot have originated a single-artifact write";
export const ARTIFACT_PRIORITY_EDIT_SURFACE_ERROR =
  "surface cannot have originated a priority write";

export const optionalArtifactEditSurface = z
  .enum(ArtifactStatusEditSurface)
  .optional()
  .catch(undefined);

export const optionalSingleArtifactEditSurface =
  optionalArtifactEditSurface.refine(
    (value) =>
      value === undefined ||
      value === ArtifactStatusEditSurface.Detail ||
      value === ArtifactStatusEditSurface.InlineCell ||
      value === ArtifactStatusEditSurface.Board,
    { message: SINGLE_ARTIFACT_EDIT_SURFACE_ERROR }
  );

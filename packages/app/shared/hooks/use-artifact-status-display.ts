"use client";

import {
  type ArtifactStatusDisplay,
  UNKNOWN_ARTIFACT_STATUS_DISPLAY,
} from "@repo/api/src/types/artifact-status-display";

export function useArtifactStatusDisplay(): ArtifactStatusDisplay | null {
  return UNKNOWN_ARTIFACT_STATUS_DISPLAY;
}

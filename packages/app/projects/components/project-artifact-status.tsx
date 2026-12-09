"use client";

import { ARTIFACT_STATUS_DETAIL } from "@repo/api/src/types/artifact-status";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import { ArtifactStatus } from "../../shared/components/artifact-status/artifact-status";
import { ArtifactStatusPresentationMark } from "../../shared/components/artifact-status/artifact-status-marks";
import { useArtifactStatusPresentation } from "../../shared/components/artifact-status/artifact-status-presentation";
import { useFeatureFlagEnabledOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import { ARTIFACT_STATUS_DETAIL_APPEARANCE } from "../../shared/lib/artifact-status-appearance";
import type { ArtifactStatusRowProps } from "../../shared/lib/artifact-status-view-contract";
import { FAILED_SESSION_STATUS_ICON_FEATURE_FLAG_KEY } from "../../shared/lib/feature-flags";

export function ProjectArtifactStatus({
  variant,
  view,
}: ArtifactStatusRowProps) {
  const failedSessionGlyph = useFeatureFlagEnabledOptional(
    FAILED_SESSION_STATUS_ICON_FEATURE_FLAG_KEY
  );
  if (
    failedSessionGlyph &&
    view.vocabulary === ArtifactStatusVocabulary.Session &&
    view.normalized.detail === ARTIFACT_STATUS_DETAIL.SessionFailed
  ) {
    return <FailedSessionStatusMark variant={variant} view={view} />;
  }
  return <ArtifactStatus variant={variant} view={view} />;
}

function FailedSessionStatusMark({ variant, view }: ArtifactStatusRowProps) {
  const presentation = useArtifactStatusPresentation(view);
  const { appearance } =
    ARTIFACT_STATUS_DETAIL_APPEARANCE[ARTIFACT_STATUS_DETAIL.SessionFailed];
  return (
    <ArtifactStatusPresentationMark
      presentation={{
        ...presentation,
        mark: { ...presentation.mark, appearance },
      }}
      variant={variant}
      vocabulary={view.vocabulary}
    />
  );
}

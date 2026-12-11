import type {
  ArtifactStatusDetail,
  DisplayedArtifactStatus,
} from "@repo/api/src/types/artifact-status";
import {
  ARTIFACT_STATUS_DETAIL,
  DISPLAYED_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import type { StatusAppearance } from "@repo/design-system/components/ui/status-icon-primitives";
import type { ToneLabelVariant } from "@repo/design-system/components/ui/tone-label";
import type { ArtifactStatusFacet } from "./artifact-status-view-contract";

export type ArtifactStatusTone = ToneLabelVariant;

export type ArtifactStatusMark = Readonly<{
  appearance: StatusAppearance;
  tone: ArtifactStatusTone;
}>;

export const ARTIFACT_STATUS_ROOT_APPEARANCE: Readonly<
  Record<DisplayedArtifactStatus, ArtifactStatusMark>
> = Object.freeze({
  [DISPLAYED_ARTIFACT_STATUS.Todo]: Object.freeze({
    appearance: "empty-ring",
    tone: "muted",
  }),
  [DISPLAYED_ARTIFACT_STATUS.InProgress]: Object.freeze({
    appearance: "half-ring",
    tone: "info",
  }),
  [DISPLAYED_ARTIFACT_STATUS.InReview]: Object.freeze({
    appearance: "three-quarter-ring",
    tone: "warning",
  }),
  [DISPLAYED_ARTIFACT_STATUS.Done]: Object.freeze({
    appearance: "success-check",
    tone: "success",
  }),
  [DISPLAYED_ARTIFACT_STATUS.Canceled]: Object.freeze({
    appearance: "foreground-x",
    tone: "muted",
  }),
  [DISPLAYED_ARTIFACT_STATUS.Unknown]: Object.freeze({
    appearance: "muted-half-ring",
    tone: "muted",
  }),
});

export const ARTIFACT_STATUS_DETAIL_APPEARANCE: Readonly<
  Record<ArtifactStatusDetail, ArtifactStatusMark>
> = Object.freeze({
  [ARTIFACT_STATUS_DETAIL.DocumentDrafting]: Object.freeze({
    appearance: "empty-ring",
    tone: "info",
  }),
  [ARTIFACT_STATUS_DETAIL.DocumentChangesRequested]: Object.freeze({
    appearance: "warning-exclamation",
    tone: "destructive",
  }),
  [ARTIFACT_STATUS_DETAIL.DocumentApproved]: Object.freeze({
    appearance: "full-ring",
    tone: "success",
  }),
  [ARTIFACT_STATUS_DETAIL.DocumentExecuted]: Object.freeze({
    appearance: "success-check",
    tone: "success",
  }),
  [ARTIFACT_STATUS_DETAIL.DocumentSuperseded]: Object.freeze({
    appearance: "foreground-x",
    tone: "muted",
  }),
  [ARTIFACT_STATUS_DETAIL.IssueTriage]: Object.freeze({
    appearance: "ai-swap",
    tone: "ai",
  }),
  [ARTIFACT_STATUS_DETAIL.IssueBacklog]: Object.freeze({
    appearance: "dashed-ring",
    tone: "muted",
  }),
  [ARTIFACT_STATUS_DETAIL.IssueBlocked]: Object.freeze({
    appearance: "warning-exclamation",
    tone: "warning",
  }),
  [ARTIFACT_STATUS_DETAIL.BranchDraft]: Object.freeze({
    appearance: "empty-ring",
    tone: "muted",
  }),
  [ARTIFACT_STATUS_DETAIL.BranchPrOpen]: Object.freeze({
    appearance: "half-ring",
    tone: "info",
  }),
  [ARTIFACT_STATUS_DETAIL.BranchReview]: Object.freeze({
    appearance: "three-quarter-ring",
    tone: "warning",
  }),
  [ARTIFACT_STATUS_DETAIL.BranchChangesRequested]: Object.freeze({
    appearance: "warning-exclamation",
    tone: "destructive",
  }),
  [ARTIFACT_STATUS_DETAIL.BranchMerged]: Object.freeze({
    appearance: "success-check",
    tone: "success",
  }),
  [ARTIFACT_STATUS_DETAIL.BranchClosedWithoutMerge]: Object.freeze({
    appearance: "foreground-x",
    tone: "muted",
  }),
  [ARTIFACT_STATUS_DETAIL.ProjectArchived]: Object.freeze({
    appearance: "success-check",
    tone: "muted",
  }),
  [ARTIFACT_STATUS_DETAIL.SessionRunning]: Object.freeze({
    appearance: "half-ring",
    tone: "info",
  }),
  [ARTIFACT_STATUS_DETAIL.SessionCompleted]: Object.freeze({
    appearance: "success-check",
    tone: "success",
  }),
  [ARTIFACT_STATUS_DETAIL.SessionFailed]: Object.freeze({
    appearance: "destructive-bolt",
    tone: "destructive",
  }),
});

export const ARTIFACT_STATUS_VOCABULARY_OVERRIDE: Readonly<
  Partial<
    Record<
      ArtifactStatusVocabulary,
      Partial<Record<DisplayedArtifactStatus, ArtifactStatusMark>>
    >
  >
> = Object.freeze({
  [ArtifactStatusVocabulary.Document]: Object.freeze({
    [DISPLAYED_ARTIFACT_STATUS.InReview]: Object.freeze({
      appearance: "half-ring",
      tone: "warning",
    }),
  }),
});

export function resolveArtifactStatusMark(
  facet: ArtifactStatusFacet
): ArtifactStatusMark {
  const { detail, root } = facet.normalized;

  if (
    detail != null &&
    Object.hasOwn(ARTIFACT_STATUS_DETAIL_APPEARANCE, detail) &&
    artifactStatusDetailBelongsTo(detail, facet.vocabulary)
  ) {
    return ARTIFACT_STATUS_DETAIL_APPEARANCE[detail];
  }

  const vocabularyOverride = Object.hasOwn(
    ARTIFACT_STATUS_VOCABULARY_OVERRIDE,
    facet.vocabulary
  )
    ? ARTIFACT_STATUS_VOCABULARY_OVERRIDE[facet.vocabulary]
    : undefined;

  if (vocabularyOverride != null && Object.hasOwn(vocabularyOverride, root)) {
    const overridden = vocabularyOverride[root];
    if (overridden != null) {
      return overridden;
    }
  }

  if (Object.hasOwn(ARTIFACT_STATUS_ROOT_APPEARANCE, root)) {
    return ARTIFACT_STATUS_ROOT_APPEARANCE[root];
  }

  return ARTIFACT_STATUS_ROOT_APPEARANCE[DISPLAYED_ARTIFACT_STATUS.Unknown];
}

const DETAIL_VOCABULARY: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    Object.values(ARTIFACT_STATUS_DETAIL).map((detail) => [
      detail,
      detail.slice(0, detail.indexOf(".")),
    ])
  )
);

export function artifactStatusDetailBelongsTo(
  detail: ArtifactStatusDetail,
  vocabulary: string
) {
  return (
    Object.hasOwn(DETAIL_VOCABULARY, detail) &&
    DETAIL_VOCABULARY[detail] === vocabulary
  );
}

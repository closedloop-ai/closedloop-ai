"use client";

import { ArtifactSectionOrdering } from "@repo/api/src/types/artifact-group-by-mode";
import {
  SERVED_SESSION_STATUS_ROW_OPTIONS,
  STORED_SESSION_STATUS_ROW_OPTIONS,
} from "@repo/app/documents/lib/row-artifact-status";
import {
  retainedStatusTableViewOrdering,
  rootFirstTableViewOrdering,
  type TableViewOrdering,
  vocabularyTableViewOrdering,
} from "@repo/app/documents/lib/table-view-pipeline";
import { useFeatureFlagGateOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import {
  ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY,
  ARTIFACT_TABLE_DISPLAYED_SESSION_STATUS_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";

export function useTableViewOrdering(
  named?: ArtifactSectionOrdering
): TableViewOrdering {
  const servedSessionStatus = useFeatureFlagGateOptional(
    ARTIFACT_TABLE_DISPLAYED_SESSION_STATUS_FEATURE_FLAG_KEY
  );
  const rootOrder = useFeatureFlagGateOptional(
    ARTIFACT_STATUS_ROOT_ORDER_FEATURE_FLAG_KEY
  );
  const rowOptions =
    servedSessionStatus.isReady && servedSessionStatus.enabled
      ? SERVED_SESSION_STATUS_ROW_OPTIONS
      : STORED_SESSION_STATUS_ROW_OPTIONS;
  if (named !== undefined) {
    return namedTableViewOrdering(named, rowOptions);
  }
  if (rootOrder.isReady && rootOrder.enabled) {
    return rootFirstTableViewOrdering(rowOptions);
  }
  return retainedStatusTableViewOrdering(rowOptions);
}

function namedTableViewOrdering(
  named: ArtifactSectionOrdering,
  rowOptions: Parameters<typeof rootFirstTableViewOrdering>[0]
): TableViewOrdering {
  if (named === ArtifactSectionOrdering.RootFirst) {
    return rootFirstTableViewOrdering(rowOptions);
  }
  if (named === ArtifactSectionOrdering.Retained) {
    return retainedStatusTableViewOrdering(rowOptions);
  }
  return vocabularyTableViewOrdering(rowOptions);
}

"use client";

import type { DocumentWithProject } from "@repo/api/src/types/document";
import { ArtifactListBulkActions } from "@repo/app/artifacts/components/artifact-list-bulk-actions";
import { DocumentsPrototypeBulkActions } from "@repo/app/documents/components/index/documents-prototype-bulk-actions";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { User } from "@repo/design-system/components/ui/user-select-popover";

export function DocumentsListBulkActions(
  props: Readonly<{
    documents: DocumentWithProject[];
    onClear: () => void;
    onRetain: (ids: readonly string[]) => void;
    users?: readonly User[];
  }>
) {
  const railEnabled = useFeatureFlagEnabledOptional(
    ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY
  );
  return railEnabled ? (
    <ArtifactListBulkActions {...props} />
  ) : (
    <DocumentsPrototypeBulkActions {...props} />
  );
}

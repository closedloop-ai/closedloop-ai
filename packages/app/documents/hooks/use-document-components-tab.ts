"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import { STORYBOOK_STORY_LINKABLE_SUBTYPES } from "@repo/api/src/types/storybook-story-link";
import {
  type DocumentStorybookComponent,
  useStorybookStoryLinks,
} from "@repo/app/documents/hooks/use-storybook-story-links";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import {
  ARTIFACT_DETAIL_TABS,
  DOCUMENT_DETAIL_TABS_WITH_COMPONENTS,
} from "@repo/app/shared/lib/artifact-detail-tab";
import { DOCUMENT_COMPONENTS_TAB_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";

const NO_COMPONENTS: readonly DocumentStorybookComponent[] = [];

export function useDocumentComponentsTab(
  document: Pick<DocumentDetail, "id" | "type">
) {
  const flagEnabled = useFeatureFlagEnabledOptional(
    DOCUMENT_COMPONENTS_TAB_FEATURE_FLAG_KEY
  );
  const linkable = STORYBOOK_STORY_LINKABLE_SUBTYPES.has(document.type);
  const query = useStorybookStoryLinks(document.id, {
    enabled: flagEnabled && linkable,
  });
  const components =
    flagEnabled && linkable ? (query.data ?? NO_COMPONENTS) : NO_COMPONENTS;
  return {
    components,
    tabs:
      components.length > 0
        ? DOCUMENT_DETAIL_TABS_WITH_COMPONENTS
        : ARTIFACT_DETAIL_TABS,
  };
}

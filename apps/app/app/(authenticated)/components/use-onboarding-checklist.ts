"use client";

import {
  ChecklistItemId,
  type OnboardingChecklistItem,
} from "@repo/api/src/types/onboarding";
import { useDetectedDesktopOs } from "@repo/app/onboarding/hooks/use-detected-desktop-os";
import { useOnboardingStatus } from "@repo/app/onboarding/hooks/use-onboarding";
import {
  type DetectedPlatform,
  describeDesktopInstallerGap,
  desktopInstallerIsPublished,
  isDesktopOs,
} from "@repo/app/onboarding/lib/desktop-platform-availability";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";

export const CHECKLIST_ITEM_ATTRIBUTE = "data-checklist-item";

export const CHECKLIST_LIST_ATTRIBUTE = "data-checklist-items";

export const CHECKLIST_LIST_SELECTOR = `[${CHECKLIST_LIST_ATTRIBUTE}]`;

export function checklistItemSelector(itemId: ChecklistItemId): string {
  return `[${CHECKLIST_ITEM_ATTRIBUTE}="${itemId}"]`;
}

export type OnboardingChecklistView = {
  readonly visible: boolean;
  readonly items: readonly OnboardingChecklistItem[];
  readonly completedCount: number;
  readonly totalCount: number;
};

export function useOnboardingChecklist(): OnboardingChecklistView {
  const { data: status } = useOnboardingStatus({
    refetchOnWindowFocus: "always",
  });
  const gdriveEnabled = useFeatureFlagEnabled("google-drive");
  const detectedOs = useDetectedDesktopOs();

  const hiddenItemIds = new Set<ChecklistItemId>();
  if (!gdriveEnabled) {
    hiddenItemIds.add(ChecklistItemId.ConnectGoogle);
  }

  const visibleItems = (status?.checklist ?? []).filter(
    (item) => !hiddenItemIds.has(item.id)
  );
  const items = visibleItems.map((item) =>
    withPlatformHonestDesktopRow(item, detectedOs)
  );
  const completedCount = items.filter((item) => item.completed).length;
  const totalCount = items.length;

  const visible =
    status?.wizardCompleted === true &&
    !status.checklistDismissed &&
    totalCount > 0;

  return {
    visible,
    items,
    completedCount,
    totalCount,
  };
}

function withPlatformHonestDesktopRow(
  item: OnboardingChecklistItem,
  detectedOs: DetectedPlatform | null
): OnboardingChecklistItem {
  if (item.id !== ChecklistItemId.DownloadDesktop || item.completed) {
    return item;
  }

  if (detectedOs === null) {
    return { ...item, external: false, href: undefined };
  }

  if (!isDesktopOs(detectedOs)) {
    return item;
  }

  if (desktopInstallerIsPublished(detectedOs)) {
    return item;
  }

  return {
    ...item,
    description: describeDesktopInstallerGap(detectedOs).headline,
    external: false,
    href: undefined,
  };
}

"use client";

import type { InsightsSection } from "@repo/api/src/types/insights";
import type { InsightsSectionData } from "@repo/app/insights/components/tile-content";
import type { ComponentProps } from "react";
import {
  AI_IMPACT_SECTIONS,
  AiImpactCard,
  type AiImpactSectionUnread,
  isAiImpactStale,
} from "./ai-impact-card";
import {
  DashboardRowState,
  resolveInsightsSectionsState,
} from "./dashboard-row-sections";
import { DashboardAiImpactSkeleton } from "./dashboard-skeletons";

export function AiImpactSlot({
  sections,
  sectionLoading,
  sectionFailed,
  sectionStale,
  getTileAvailability,
  githubConnect,
}: {
  getTileAvailability?: ComponentProps<
    typeof AiImpactCard
  >["getTileAvailability"];
  githubConnect?: ComponentProps<typeof AiImpactCard>["githubConnect"];
  sections: InsightsSectionData;
  sectionLoading: Record<InsightsSection, boolean>;
  sectionFailed: Record<InsightsSection, boolean>;
  sectionStale: Record<InsightsSection, boolean>;
}) {
  const state = resolveAiImpactState(sectionLoading, sectionFailed);
  if (state === DashboardRowState.Loading) {
    return <DashboardAiImpactSkeleton />;
  }
  return (
    <AiImpactCard
      getTileAvailability={getTileAvailability}
      githubConnect={githubConnect}
      sections={sections}
      sectionUnread={aiImpactSectionUnread(sectionLoading, sectionFailed)}
      stale={isAiImpactStale(sectionStale)}
    />
  );
}

function aiImpactSectionUnread(
  sectionLoading: Record<InsightsSection, boolean>,
  sectionFailed: Record<InsightsSection, boolean>
): AiImpactSectionUnread {
  const unread: AiImpactSectionUnread = {};
  for (const section of AI_IMPACT_SECTIONS) {
    unread[section] =
      sectionFailed[section] === true || sectionLoading[section] !== false;
  }
  return unread;
}

export function resolveAiImpactState(
  sectionLoading: Record<InsightsSection, boolean>,
  sectionFailed: Record<InsightsSection, boolean>
): DashboardRowState {
  return resolveInsightsSectionsState(
    AI_IMPACT_SECTIONS,
    sectionLoading,
    sectionFailed
  );
}

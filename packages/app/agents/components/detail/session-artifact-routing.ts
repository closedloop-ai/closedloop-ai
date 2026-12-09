import { SessionDetailTab } from "@repo/app/agents/components/detail/session-detail-tabs";
import type { ArtifactDetailRouteConfig } from "@repo/app/shared/components/artifact-detail-shell/use-artifact-detail-tab-route";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  type ArtifactDetailTab,
  ArtifactDetailTab as ArtifactTab,
} from "@repo/app/shared/lib/artifact-detail-tab";

export const SESSION_ARTIFACT_TABS = [
  ArtifactTab.Sessions,
  ArtifactTab.Details,
  ArtifactTab.Activity,
] as const;

export const SESSION_ARTIFACT_TAB_LABELS = {
  [ArtifactTab.Sessions]: "Session",
  [ArtifactTab.Details]: ARTIFACT_DETAIL_TAB_LABELS[ArtifactTab.Details],
  [ArtifactTab.Activity]: ARTIFACT_DETAIL_TAB_LABELS[ArtifactTab.Activity],
} as const satisfies Readonly<Record<SessionArtifactTab, string>>;

export const SESSION_ARTIFACT_TAB_ALIASES = {
  [SessionDetailTab.Overview]: ArtifactTab.Sessions,
  [SessionDetailTab.Trace]: ArtifactTab.Sessions,
  [ArtifactTab.Artifact]: ArtifactTab.Sessions,
} as const satisfies Readonly<
  Record<SessionDetailTab | typeof ArtifactTab.Artifact, ArtifactDetailTab>
>;

export const SESSION_ARTIFACT_ROUTE_CONFIG: ArtifactDetailRouteConfig<
  (typeof SESSION_ARTIFACT_TABS)[number]
> = {
  aliases: SESSION_ARTIFACT_TAB_ALIASES,
  tabs: SESSION_ARTIFACT_TABS,
};

export type SessionArtifactTab = (typeof SESSION_ARTIFACT_TABS)[number];

export function sessionArtifactTabLabel(tab: ArtifactDetailTab): string {
  const labels: Readonly<Partial<Record<ArtifactDetailTab, string>>> =
    SESSION_ARTIFACT_TAB_LABELS;
  return labels[tab] ?? ARTIFACT_DETAIL_TAB_LABELS[tab];
}

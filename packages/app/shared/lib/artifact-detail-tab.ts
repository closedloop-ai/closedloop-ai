import { ArtifactDetailTab as ContractArtifactDetailTab } from "@repo/api/src/types/artifact-detail-tab";

export const ArtifactDetailTab = ContractArtifactDetailTab;
export type ArtifactDetailTab = ContractArtifactDetailTab;

export const ARTIFACT_DETAIL_TAB_LABELS: Readonly<
  Record<ArtifactDetailTab, string>
> = {
  [ArtifactDetailTab.Artifact]: "Artifact",
  [ArtifactDetailTab.Details]: "Details",
  [ArtifactDetailTab.Sessions]: "Sessions",
  [ArtifactDetailTab.Activity]: "Activity",
  [ArtifactDetailTab.Components]: "Components",
};

export const ARTIFACT_DETAIL_TABS = [
  ArtifactDetailTab.Artifact,
  ArtifactDetailTab.Sessions,
  ArtifactDetailTab.Details,
  ArtifactDetailTab.Activity,
] as const satisfies readonly ArtifactDetailTab[];

export type SharedArtifactDetailTab = (typeof ARTIFACT_DETAIL_TABS)[number];

export const DOCUMENT_DETAIL_TABS_WITH_COMPONENTS = [
  ...ARTIFACT_DETAIL_TABS,
  ArtifactDetailTab.Components,
] as const satisfies readonly ArtifactDetailTab[];

type AssertNever<T extends never> = T;
export type ArtifactDetailTabsAreExhaustive = AssertNever<
  Exclude<
    ArtifactDetailTab,
    (typeof DOCUMENT_DETAIL_TABS_WITH_COMPONENTS)[number]
  >
>;

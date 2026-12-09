"use client";

import { createContext, type ReactNode, useContext } from "react";
import { ArtifactDetailTab } from "../../lib/artifact-detail-tab";

const ArtifactDetailContentOnlyContext =
  createContext<ArtifactDetailTab | null>(null);

export function ArtifactDetailContentOnly({
  tab = ArtifactDetailTab.Artifact,
  children,
}: {
  tab?: ArtifactDetailTab;
  children: ReactNode;
}) {
  return (
    <ArtifactDetailContentOnlyContext.Provider value={tab}>
      {children}
    </ArtifactDetailContentOnlyContext.Provider>
  );
}

export function useArtifactDetailContentOnly(): boolean {
  return useContext(ArtifactDetailContentOnlyContext) !== null;
}

export function useArtifactDetailContentTab(): ArtifactDetailTab | null {
  return useContext(ArtifactDetailContentOnlyContext);
}

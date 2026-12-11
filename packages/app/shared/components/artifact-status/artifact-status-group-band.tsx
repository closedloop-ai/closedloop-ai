import { ArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import {
  type ArtifactStatusFacet,
  ArtifactStatusVariant,
} from "@repo/app/shared/lib/artifact-status-view-contract";
import type { ReactNode } from "react";

export function presentArtifactStatusBand<
  T extends { label: string; icon?: ReactNode },
>(band: T, facet: ArtifactStatusFacet): T {
  return {
    ...band,
    icon: (
      <ArtifactStatus
        facet={facet}
        variant={ArtifactStatusVariant.BulkOption}
      />
    ),
    label: "",
  };
}

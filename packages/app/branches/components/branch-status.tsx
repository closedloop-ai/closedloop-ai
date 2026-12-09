"use client";

import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import { ArtifactStatus as UniversalArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { artifactStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { type BranchRow, branchStatusEvidence } from "../lib/branch-row";

export function renderBranchStatus(
  row: Pick<BranchRow, "rawStatus" | "status">,
  artifactId: string
) {
  return <BranchStatusMark artifactId={artifactId} row={row} />;
}

function BranchStatusMark({
  artifactId,
  row,
}: Readonly<{
  artifactId: string;
  row: Pick<BranchRow, "rawStatus" | "status">;
}>) {
  return (
    <UniversalArtifactStatus
      variant={ArtifactStatusVariant.CompactCell}
      view={artifactStatusView(
        artifactId,
        ArtifactStatusVocabulary.Branch,
        branchStatusEvidence(row)
      )}
    />
  );
}

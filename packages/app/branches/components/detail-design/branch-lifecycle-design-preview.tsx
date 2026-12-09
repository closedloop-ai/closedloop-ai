"use client";

import { ArtifactCanvasPanel } from "@repo/app/shared/components/artifact-detail-shell/artifact-canvas-panel";
import { useState } from "react";
import { BranchLifecycleArtifactLayout } from "../detail/branch-lifecycle-artifact-layout";
import { FilesChangedStandIn } from "./branch-detail-design-preview";
import {
  BRANCH_LIFECYCLE_FILES,
  type BranchLifecycleState,
  branchLifecycleDetail,
  branchLifecycleDetailForPullRequest,
} from "./branch-lifecycle-design-fixtures";
import { BRANCH_LIFECYCLE_AS_OF } from "./branch-lifecycle-design-kpis";

export function BranchLifecycleArtifactPanel({
  state,
}: Readonly<{ state: BranchLifecycleState }>) {
  const initial = branchLifecycleDetail(state);
  const [selectedId, setSelectedId] = useState<string | null>(
    initial.associatedPullRequests?.selectedId ?? null
  );
  const detail = selectedId
    ? branchLifecycleDetailForPullRequest(state, selectedId)
    : initial;
  const pullRequestId = detail.selectedPullRequest?.id ?? null;

  return (
    <ArtifactCanvasPanel label="Branch">
      <BranchLifecycleArtifactLayout
        branch={initial}
        detail={detail}
        filesPanel={
          <FilesChangedStandIn
            files={
              pullRequestId ? (BRANCH_LIFECYCLE_FILES[pullRequestId] ?? []) : []
            }
          />
        }
        getArtifactHref={artifactHref}
        now={Date.parse(BRANCH_LIFECYCLE_AS_OF[state])}
        onSelectionChange={(identity) =>
          setSelectedId(
            `${identity.repositoryFullName}#${identity.pullRequestNumber}`
          )
        }
        selectedId={selectedId}
      />
    </ArtifactCanvasPanel>
  );
}

function artifactHref(slug: string) {
  return `https://closedloop.invalid/artifacts/${slug.toLowerCase()}`;
}

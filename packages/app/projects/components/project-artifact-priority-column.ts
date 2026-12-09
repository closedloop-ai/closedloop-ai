import { artifactPriorityColumn } from "../../artifacts/components/artifact-list-model";
import { NO_PRIORITY_LABEL } from "../../documents/lib/group-by";
import { ARTIFACT_GROUP_NO_VALUE } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import type { ArtifactListColumnExtension } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";

export function projectArtifactPriorityColumn(): ArtifactListColumnExtension {
  return {
    ...artifactPriorityColumn(),
    emptyFilterOption: {
      id: ARTIFACT_GROUP_NO_VALUE,
      label: NO_PRIORITY_LABEL,
    },
  };
}

import type { ArtifactStatus } from "@repo/api/src/types/document";
import type { PriorityFacetValue } from "@repo/app/documents/components/table/document-table-filters";

export type MyTasksArtifactFilters = {
  priorities: PriorityFacetValue[];
  projectIds: string[];
  statuses: ArtifactStatus[];
};

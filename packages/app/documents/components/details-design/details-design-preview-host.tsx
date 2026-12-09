"use client";

import { getPullRequestHref } from "@repo/app/agents/components/detail/session-pull-request-links";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import {
  getRouteForSlug,
  withOrgSlug,
} from "@repo/app/documents/lib/document-navigation";
import type {
  DetailsDesignHost,
  DetailsPriorityEditorProps,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { ArtifactPriorityVariant } from "@repo/app/shared/lib/artifact-priority-ownership";
import { SessionCostCell } from "./details-design-session-cells";

const FIXTURE_ORG_SLUG = "fixture-org";

export const DETAILS_DESIGN_HOST: DetailsDesignHost = {
  artifact: (slug) => withOrgSlug(FIXTURE_ORG_SLUG, getRouteForSlug(slug)),
  branch: (branchId) => `/${FIXTURE_ORG_SLUG}/branches/${branchId}`,
  pullRequest: (num, repositoryFullName) =>
    getPullRequestHref({ num, status: "", title: "" }, repositoryFullName),
  sessionCost: () => <SessionCostCell />,
};

export function DetailsPriorityEditorHost({
  mutationActivity,
  onSelect,
  priority,
  support,
}: DetailsPriorityEditorProps) {
  return (
    <ArtifactPriorityEditor
      className="-mx-1 rounded px-1"
      mutationActivity={mutationActivity}
      onSelect={onSelect}
      priority={priority}
      support={support}
      variant={ArtifactPriorityVariant.DetailField}
    />
  );
}

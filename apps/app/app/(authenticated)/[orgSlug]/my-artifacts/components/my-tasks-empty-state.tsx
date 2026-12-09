"use client";

import { DocumentType } from "@repo/api/src/types/document";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import { IssueCreationDialog } from "@repo/app/issues/components/issue-creation/issue-creation-dialog";
import { useLastUsedIssueProject } from "@repo/app/issues/components/issue-creation/use-last-used-issue-project";
import { MyTasksRecencyEmptyState } from "@repo/app/my-tasks/components/my-tasks-recency-empty-state";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { CheckSquareIcon } from "lucide-react";
import { useState } from "react";
import { CreateDocumentModal } from "@/app/(authenticated)/[orgSlug]/teams/[teamId]/projects/[projectId]/components/create-document-modal";
import { TeamModal } from "@/app/(authenticated)/[orgSlug]/teams/components/team-modal";

type MyTasksEmptyStateProps = {
  readonly projects: ProjectWithDetails[];
  readonly recencyWindow?: { readonly onShowAll: () => void } | null;
};

export function MyTasksEmptyState({
  projects,
  recencyWindow,
}: MyTasksEmptyStateProps) {
  const [prdTarget, setPrdTarget] = useState<{
    projectId: string;
    teamId: string;
  } | null>(null);
  const [showFeatureModal, setShowFeatureModal] = useState(false);
  const lastUsedProject = useLastUsedIssueProject();

  if (recencyWindow) {
    return <MyTasksRecencyEmptyState onShowAll={recencyWindow.onShowAll} />;
  }

  const defaultProject =
    projects.find(
      (project) =>
        project.id === lastUsedProject.projectId &&
        project.teams[0] !== undefined
    ) ?? projects[0];
  const defaultTeamId = defaultProject?.teams[0]?.id;

  const hasProjectContext = !!defaultProject && !!defaultTeamId;

  return (
    <>
      <EmptyState
        action={
          hasProjectContext ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                onClick={() =>
                  setPrdTarget({
                    projectId: defaultProject.id,
                    teamId: defaultTeamId,
                  })
                }
              >
                Create PRD
              </Button>
              <Button
                onClick={() => setShowFeatureModal(true)}
                variant="outline"
              >
                Create Issue
              </Button>
            </div>
          ) : (
            <TeamModal
              trigger={<Button variant="outline">Create a Team</Button>}
            />
          )
        }
        description={
          hasProjectContext
            ? "Ready to start something new?"
            : "Create a team to start assigning work."
        }
        icon={CheckSquareIcon}
        title="Your queue is clear"
      />

      {hasProjectContext && (
        <>
          <CreateDocumentModal
            documentType={DocumentType.Prd}
            onOpenChange={(open) => {
              if (!open) {
                setPrdTarget(null);
              }
            }}
            open={prdTarget !== null}
            projectId={prdTarget?.projectId ?? defaultProject.id}
            teamId={prdTarget?.teamId ?? defaultTeamId}
          />
          <IssueCreationDialog
            onOpenChange={setShowFeatureModal}
            open={showFeatureModal}
          />
        </>
      )}
    </>
  );
}

"use client";

import { useState } from "react";
import { useArtifactListRowActions } from "../../artifacts/components/artifact-list-row-actions";
import {
  IssueCreationDialog,
  type IssueCreationDialogProps,
} from "../../issues/components/issue-creation/issue-creation-dialog";

/** Project Details supplies the parent and scope to the shipped Issue composer. */
export function useProjectArtifactRowMenu({
  projectId,
  teamId,
  ...actions
}: Readonly<ProjectRowMenuOptions>) {
  const [parentIssue, setParentIssue] =
    useState<IssueCreationDialogProps["parentIssue"]>();
  const rowMenu = useArtifactListRowActions({
    ...actions,
    addSubIssue: setParentIssue,
  });

  return {
    host: rowMenu.host,
    dialogs: (
      <>
        {rowMenu.dialogs}
        {parentIssue ? (
          <IssueCreationDialog
            initialDraft={{ projectId, teamId }}
            onOpenChange={(open) => {
              if (!open) {
                setParentIssue(undefined);
              }
            }}
            open
            parentIssue={parentIssue}
          />
        ) : null}
      </>
    ),
  };
}

type ProjectRowMenuOptions = Pick<
  Parameters<typeof useArtifactListRowActions>[0],
  "links" | "markComplete" | "resolveTarget" | "selection"
> & {
  projectId: string;
  teamId: string;
};

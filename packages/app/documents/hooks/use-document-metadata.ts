"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { Priority } from "@repo/api/src/types/common";
import type {
  ArtifactStatus,
  DocumentWithProject,
} from "@repo/api/src/types/document";
import { transformApiUserToSelectUser } from "@repo/app/shared/lib/user-utils";
import { useTeamMembers } from "@repo/app/teams/hooks/use-team-members";
import { toast } from "@repo/design-system/components/ui/sonner";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useUpdateDocument } from "./use-documents";

type UseArtifactMetadataConfig = {
  artifact: DocumentWithProject;
};

function assigneeToUser(
  assignee: DocumentWithProject["assignee"]
): User | null {
  if (!assignee) {
    return null;
  }
  return transformApiUserToSelectUser(assignee);
}

function approverToUser(
  approver: DocumentWithProject["approver"]
): User | null {
  if (!approver) {
    return null;
  }
  return transformApiUserToSelectUser(approver);
}

export function useDocumentMetadata(config: UseArtifactMetadataConfig) {
  const { artifact } = config;

  const updateArtifact = useUpdateDocument();

  const [status, setStatus] = useState(artifact.status);
  const [priority, setPriority] = useState<Priority | null>(artifact.priority);
  const [assignee, setAssignee] = useState<User | null>(() =>
    assigneeToUser(artifact.assignee)
  );

  const approver = useMemo(
    () => approverToUser(artifact.approver),
    [artifact.approver]
  );

  const teamIds = useMemo(
    () => artifact.project?.teams?.map((team) => team.id) ?? [],
    [artifact.project?.teams]
  );
  const { members: teamMembers } = useTeamMembers({ teamIds });

  const isUpdating = updateArtifact.isPending;

  useEffect(() => {
    setStatus(artifact.status);
    setPriority(artifact.priority);
    setAssignee(assigneeToUser(artifact.assignee));
  }, [artifact.status, artifact.priority, artifact.assignee]);

  const handleMetadataUpdate = useCallback(
    (
      updates: Partial<{
        status: ArtifactStatus;
        surface: ArtifactStatusEditSurface;
        priority: Priority | null;
        parentId: string | null;
        approverId: string | null;
        assigneeId: string | null;
      }>
    ) => {
      updateArtifact.mutate(
        { id: artifact.id, ...updates },
        {
          onSuccess: () => {
            toast.success("Changes saved");
          },
          onError: () => {
            if (updates.status !== undefined) {
              setStatus(artifact.status);
            }
            if (updates.priority !== undefined) {
              setPriority(artifact.priority);
            }
            if (updates.assigneeId !== undefined) {
              setAssignee(assigneeToUser(artifact.assignee));
            }
          },
        }
      );
    },
    [artifact, updateArtifact]
  );

  const handleStatusChange = useCallback(
    (newStatus: ArtifactStatus) => {
      setStatus(newStatus);
      handleMetadataUpdate({
        status: newStatus,
        surface: ArtifactStatusEditSurface.Detail,
      });
    },
    [handleMetadataUpdate]
  );

  const handlePriorityChange = useCallback(
    (newPriority: Priority | null) => {
      setPriority(newPriority);
      handleMetadataUpdate({
        priority: newPriority,
        surface: ArtifactStatusEditSurface.Detail,
      });
    },
    [handleMetadataUpdate]
  );

  const handleApproverSelect = useCallback(
    (user: User | null) => {
      handleMetadataUpdate({
        approverId: user?.id ?? null,
        surface: ArtifactStatusEditSurface.Detail,
      });
    },
    [handleMetadataUpdate]
  );

  const handleParentChange = useCallback(
    (parentId: string | null) => {
      handleMetadataUpdate({
        parentId,
        surface: ArtifactStatusEditSurface.Detail,
      });
    },
    [handleMetadataUpdate]
  );

  const handleAssigneeChange = useCallback(
    (user: User | null) => {
      setAssignee(user);
      handleMetadataUpdate({
        assigneeId: user?.id ?? null,
        surface: ArtifactStatusEditSurface.Detail,
      });
    },
    [handleMetadataUpdate]
  );

  return {
    status,
    statusMutation: artifact.statusMutation,
    priority,
    approver,
    assignee,
    teamMembers,

    handleStatusChange,

    handlePriorityChange,

    handleApproverSelect,

    handleParentChange,

    handleAssigneeChange,

    isUpdating,
  };
}

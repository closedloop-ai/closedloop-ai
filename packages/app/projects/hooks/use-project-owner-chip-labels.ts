"use client";

import { useMemo } from "react";
import type { GenericArtifact } from "../../shared/components/generic-artifact-surface/preview/fixtures";
import { useOrgUsersAsPopoverUsers } from "../../users/hooks/use-org-users-as-popover-users";
import { projectArtifactOwnerLabels } from "../lib/project-artifact-list-helpers";

export function useProjectOwnerChipLabels(rows: readonly GenericArtifact[]) {
  const organizationUsers = useOrgUsersAsPopoverUsers();
  return useMemo(
    () => projectArtifactOwnerLabels(rows, organizationUsers),
    [rows, organizationUsers]
  );
}

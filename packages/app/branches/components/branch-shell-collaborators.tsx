"use client";

import {
  Collaborators,
  collaboratorPeopleFromSource,
} from "@repo/app/shared/components/collaborators";
import { useBranchShellCollaborators } from "../hooks/use-branch-shell-collaborators";

export function BranchShellCollaborators({ branchId }: { branchId: string }) {
  const { collaborators, isPending } = useBranchShellCollaborators(branchId);
  if (isPending) {
    return null;
  }
  return <Collaborators people={collaboratorPeopleFromSource(collaborators)} />;
}

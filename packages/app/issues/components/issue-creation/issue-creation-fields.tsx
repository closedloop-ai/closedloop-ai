"use client";

import type { DocumentWithProject } from "@repo/api/src/types/document";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import type { TeamRepository, TeamWithCounts } from "@repo/api/src/types/teams";
import {
  type ArtifactCreationField,
  CreationFieldPlacement,
} from "@repo/app/shared/components/artifact-creation/artifact-creation-schema";
import { BoxIcon, FolderIcon, GitBranchIcon, LinkIcon } from "lucide-react";
import { issueScopeProjectChoices } from "./issue-creation-scope";

export const IssueCreationFieldId = {
  DependencyNotes: "dependencies",
  LinkedArtifacts: "linked-artifacts",
  Owner: "owner",
  Priority: "priority",
  Project: "project",
  Repository: "repository",
  Status: "status",
  Team: "team",
} as const;

export type IssueCreationChoices = {
  teams: readonly TeamWithCounts[];
  projects: readonly ProjectWithDetails[];
  repositories: readonly TeamRepository[];
  linkableArtifacts: readonly Pick<DocumentWithProject, "id" | "title">[];
  linkableArtifactsLoading?: boolean;
};

export function issueCreationFields({
  choices,
  fixedProject,
  fixedScope,
  onLinkedArtifactsIntent,
  projectChoicesTeamId,
  repository,
  teamId,
}: Readonly<{
  choices: IssueCreationChoices;
  fixedProject: boolean;
  fixedScope?: {
    projectId: string | null;
    projectName?: string;
    teamName?: string;
  };
  onLinkedArtifactsIntent?: () => void;
  projectChoicesTeamId: string | null;
  repository: string | null;
  teamId: string | null;
}>): {
  header: ArtifactCreationField[];
  overflow: ArtifactCreationField[];
} {
  const projects = issueScopeProjectChoices(
    choices.projects,
    projectChoicesTeamId
  );
  const header: ArtifactCreationField[] = [
    {
      clearable: true,
      icon: <BoxIcon />,
      id: IssueCreationFieldId.Team,
      kind: "choice",
      label: "Team",
      options: withFixedOption(
        choices.teams.map((team) => ({ label: team.name, value: team.id })),
        fixedProject ? teamId : null,
        fixedScope?.teamName
      ),
      placement: CreationFieldPlacement.Header,
      readOnly: fixedProject,
      searchLabel: "Set team…",
    },
    {
      clearable: true,
      closeOnSelect: true,
      icon: <FolderIcon />,
      id: IssueCreationFieldId.Project,
      kind: "choice",
      label: "Project",
      options: withFixedOption(
        projects.map((project) => ({ label: project.name, value: project.id })),
        fixedProject ? (fixedScope?.projectId ?? null) : null,
        fixedScope?.projectName
      ),
      placement: CreationFieldPlacement.Header,
      readOnly: fixedProject,
      required: true,
      searchLabel: "Set project…",
    },
  ];
  const overflow: ArtifactCreationField[] = [
    {
      clearable: true,
      icon: <GitBranchIcon />,
      id: IssueCreationFieldId.Repository,
      kind: "choice",
      label: "Repository",
      options: repositoryOptions(choices.repositories, repository),
      placement: CreationFieldPlacement.Overflow,
      searchLabel: "Set repository…",
    },
    {
      formatSelection: (selected) => `${selected.length} linked artifacts`,
      icon: <LinkIcon />,
      id: IssueCreationFieldId.LinkedArtifacts,
      isLoading: choices.linkableArtifactsLoading,
      kind: "choice",
      label: "Linked artifacts",
      multiple: true,
      onIntent: onLinkedArtifactsIntent,
      options: choices.linkableArtifacts.map((artifact) => ({
        label: artifact.title,
        value: artifact.id,
      })),
      placement: CreationFieldPlacement.Overflow,
      searchLabel: "Link artifacts…",
    },
  ];
  return { header, overflow };
}

function repositoryOptions(
  repositories: readonly TeamRepository[],
  selected: string | null
): { label: string; value: string }[] {
  const options = repositories.map(({ repository }) => ({
    label: repository.fullName,
    value: repository.fullName,
  }));
  if (selected && !options.some((option) => option.value === selected)) {
    options.push({ label: selected, value: selected });
  }
  return options;
}

function withFixedOption(
  options: { label: string; value: string }[],
  fixedId: string | null,
  fixedName: string | undefined
): { label: string; value: string }[] {
  if (
    fixedId === null ||
    !fixedName ||
    options.some((option) => option.value === fixedId)
  ) {
    return options;
  }
  return [...options, { label: fixedName, value: fixedId }];
}

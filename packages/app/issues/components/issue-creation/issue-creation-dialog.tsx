"use client";

import type { Priority } from "@repo/api/src/types/common";
import {
  type Document,
  DocumentType,
  ISSUE_STATUS_OPTIONS,
  IssueStatus,
} from "@repo/api/src/types/document";

import { useCreationOwner } from "@repo/app/artifacts/components/creation-owner-field";

import { creationPriorityField } from "@repo/app/documents/components/creation-priority-field";
import { useDocumentsByProject } from "@repo/app/documents/hooks/use-documents";
import { useIssueCreate } from "@repo/app/issues/hooks/use-issue-create";
import { ISSUE_CREATE_FAILURE_MESSAGE } from "@repo/app/issues/lib/issue-create-failure";

import { useProjects } from "@repo/app/projects/hooks/use-projects";
import {
  ArtifactCreationDialog,
  SUPPRESS_CREATION_ERROR_TOAST,
} from "@repo/app/shared/components/artifact-creation/artifact-creation-dialog";
import type {
  ArtifactCreationField,
  ArtifactCreationFieldValues,
  CreationFieldValue,
} from "@repo/app/shared/components/artifact-creation/artifact-creation-schema";
import {
  type CreateFailureAccount,
  describeCreateTimeout,
} from "@repo/app/shared/components/artifact-creation/creation-failure";
import { creationStatusField } from "@repo/app/shared/components/artifact-creation/creation-status-field";

import { useTeamRepositories, useTeams } from "@repo/app/teams/hooks/use-teams";
import { useMemo, useState } from "react";
import {
  type IssueCreationChoices,
  IssueCreationFieldId,
  issueCreationFields,
} from "./issue-creation-fields";
import {
  type IssueScope,
  launchIssueScope,
  selectIssueProject,
  selectIssueTeam,
} from "./issue-creation-scope";
import { useLastUsedIssueProject } from "./use-last-used-issue-project";

export type IssueCreationDraft = {
  title?: string;
  body?: string;
  teamId?: string | null;
  projectId?: string | null;

  projectName?: string;
  teamName?: string;
  status?: IssueStatus;
  ownerId?: string | null;
  priority?: Priority | null;
  repository?: string | null;
};

export type IssueCreationDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;

  initialDraft?: IssueCreationDraft;

  fixedProject?: boolean;

  onSuccess?: (issue: Document) => void;

  extraFields?: readonly ArtifactCreationField[];
  /**
   * Add sub-issue (ISS-14491): this issue starts linked, so the new issue is
   * created as its sub-issue (`useIssueCreate` writes the PRODUCES link).
   */
  parentIssue?: Pick<Document, "id" | "title">;
};

export function IssueCreationDialog({
  extraFields = [],
  fixedProject = false,
  initialDraft,
  onOpenChange,
  onSuccess,
  open,
  parentIssue,
}: Readonly<IssueCreationDialogProps>) {
  const start = startingState(initialDraft);
  const [title, setTitle] = useState(start.title);
  const [body, setBody] = useState(start.body);

  const [pickedScope, setPickedScope] = useState<IssueScope | null>(null);

  const [latchedLaunch, setLatchedLaunch] = useState<IssueScope | null>(null);
  const lastUsedProject = useLastUsedIssueProject();
  const [values, setValues] = useState(start.values);
  const [extraValues, setExtraValues] = useState<ArtifactCreationFieldValues>(
    {}
  );
  // The launch parent survives project selection. Other links belong to the
  // project under which they were picked.
  const [includeParent, setIncludeParent] = useState(true);
  const [linkedPick, setLinkedPick] = useState<{
    projectId: string | null;
    ids: readonly string[];
  }>(NO_LINKED_ARTIFACTS);

  const [linkablesWanted, setLinkablesWanted] = useState(false);
  const [createMore, setCreateMore] = useState(false);
  const [dirtyResetVersion, setDirtyResetVersion] = useState(0);
  const [failed, setFailed] = useState<CreateFailureAccount | null>(null);
  const owner = useCreationOwner({
    id: IssueCreationFieldId.Owner,
    initialOwnerId: initialDraft?.ownerId,
    open,
  });

  const teams = useTeams({ enabled: open });
  const projects = useProjects(undefined, { enabled: open });
  const liveLaunch = useMemo(
    () =>
      launchIssueScope({
        draft: initialDraft,
        lastUsedProjectId: lastUsedProject.projectId,
        projects: projects.data ?? [],
      }),
    [initialDraft, lastUsedProject.projectId, projects.data]
  );
  if (open && latchedLaunch === null && projects.data !== undefined) {
    setLatchedLaunch(liveLaunch);
  }
  const launchScope = stillOffered(latchedLaunch, initialDraft, projects.data)
    ? latchedLaunch
    : liveLaunch;
  const scope = pickedScope ?? launchScope;
  const pickedLinks =
    linkedPick.projectId === scope.projectId ? linkedPick.ids : NO_LINKED_IDS;
  const linked =
    parentIssue && includeParent
      ? [parentIssue.id, ...pickedLinks]
      : pickedLinks;
  const repositories = useTeamRepositories(scope.teamId ?? "", {
    enabled: open && scope.teamId !== null,
  });
  const linkableAsked = open && scope.projectId !== null && linkablesWanted;
  const linkable = useDocumentsByProject(scope.projectId ?? "", {
    enabled: linkableAsked,
  });

  const linkableLoading = linkableAsked && linkable.isPending;
  const choices = useMemo(
    () => ({
      linkableArtifacts: withLaunchParent(linkable.data ?? [], parentIssue),
      linkableArtifactsLoading: linkableLoading,
      projects: projects.data ?? [],
      repositories: repositories.data ?? [],
      teams: teams.data ?? [],
    }),
    [
      linkable.data,
      linkableLoading,
      parentIssue,
      projects.data,
      repositories.data,
      teams.data,
    ]
  );

  const issueCreate = useIssueCreate(SUPPRESS_CREATION_ERROR_TOAST);

  const reset = () => {
    const fresh = startingState(initialDraft);
    setTitle(fresh.title);
    setBody(fresh.body);
    setPickedScope(null);
    setLatchedLaunch(null);
    setValues(fresh.values);
    setExtraValues({});
    setLinkedPick(NO_LINKED_ARTIFACTS);
    setIncludeParent(true);
    setLinkablesWanted(false);
    setCreateMore(false);
    setFailed(null);
    owner.reset();
  };

  const setValue = (fieldId: string, next: CreationFieldValue) => {
    const id = typeof next === "string" ? next : null;
    if (fieldId === IssueCreationFieldId.Team) {
      setPickedScope(selectIssueTeam(scope, id, choices.projects));
      return;
    }
    if (fieldId === IssueCreationFieldId.Project) {
      setPickedScope(selectIssueProject(scope, id, choices.projects));
      setLinkedPick(NO_LINKED_ARTIFACTS);
      return;
    }
    if (fieldId === IssueCreationFieldId.LinkedArtifacts) {
      const selected = Array.isArray(next) ? next : [];
      if (parentIssue) {
        setIncludeParent(selected.includes(parentIssue.id));
      }
      setLinkedPick({
        ids: selected.filter((value) => value !== parentIssue?.id),
        projectId: scope.projectId,
      });
      return;
    }
    if (fieldId === IssueCreationFieldId.Repository) {
      setValues((current) => ({ ...current, repository: id }));
      return;
    }
    setExtraValues((current) => ({ ...current, [fieldId]: next }));
  };

  const submit = () => {
    const projectId = scope.projectId;
    if (projectId === null) {
      return;
    }
    setFailed(null);
    issueCreate.create(
      {
        assigneeId: owner.ownerId ?? undefined,
        content: body,
        projectId,
        status: values.status,
        title: title.trim(),
        type: DocumentType.Feature,
        ...(values.priority ? { priority: values.priority } : {}),
        ...(values.repository
          ? {
              repositorySelection: { primary: { fullName: values.repository } },
            }
          : {}),
      },
      linked,
      {
        onCreated: (issue, relationshipsSaved) => {
          lastUsedProject.remember(projectId);
          if (createMore) {
            setTitle("");
            setBody("");
            setLinkedPick(NO_LINKED_ARTIFACTS);
            setIncludeParent(false);
            setDirtyResetVersion((version) => version + 1);
            return;
          }
          reset();
          onOpenChange(false);
          issueCreate.announceCreated(issue, relationshipsSaved, onSuccess);
        },
        onError: (error) => {
          setFailed(
            describeCreateTimeout(error) ?? {
              description: ISSUE_CREATE_FAILURE_MESSAGE,
            }
          );
        },
      }
    );
  };

  const { header, overflow } = issueCreationFields({
    choices,
    fixedProject,
    fixedScope: {
      projectId: scope.projectId,
      projectName: initialDraft?.projectName,
      teamName: initialDraft?.teamName,
    },
    onLinkedArtifactsIntent: () => setLinkablesWanted(true),

    projectChoicesTeamId:
      pickedScope !== null || launchNamedScope(initialDraft)
        ? scope.teamId
        : null,
    repository: values.repository,
    teamId: scope.teamId,
  });
  const fields: ArtifactCreationField[] = [
    ...header,
    creationStatusField({
      documentType: DocumentType.Feature,
      id: IssueCreationFieldId.Status,
      onChange: (status) => setValues((current) => ({ ...current, status })),
      options: ISSUE_STATUS_OPTIONS,
      status: values.status,
    }),
    owner.field,
    creationPriorityField({
      id: IssueCreationFieldId.Priority,
      onChange: (priority) =>
        setValues((current) => ({ ...current, priority })),
      priority: values.priority,
    }),
    ...overflow,
    ...extraFields,
  ];

  const scopeEdited =
    scope.projectId !== launchScope.projectId ||
    scope.teamId !== launchScope.teamId;
  const dirtyValues: ArtifactCreationFieldValues = {
    [IssueCreationFieldId.Team]: scopeEdited ? `edited:${scope.teamId}` : null,
    [IssueCreationFieldId.Project]: scopeEdited
      ? `edited:${scope.projectId}`
      : null,
    [IssueCreationFieldId.Status]: values.status,
    [IssueCreationFieldId.Owner]: owner.selectionKey,
    [IssueCreationFieldId.Priority]: values.priority,
    [IssueCreationFieldId.Repository]: values.repository,
    [IssueCreationFieldId.LinkedArtifacts]: linked,
    ...extraValues,
  };

  return (
    <ArtifactCreationDialog
      body={body}
      confirmDiscard
      createMore={{ checked: createMore, onCheckedChange: setCreateMore }}
      dirtyValues={dirtyValues}
      failure={failed}
      onBodyChange={setBody}
      onOpenChange={onOpenChange}
      onReset={reset}
      onSubmit={submit}
      onTitleChange={setTitle}
      onValueChange={setValue}
      open={open}
      resetDirtyBaselineVersion={dirtyResetVersion}
      schema={{
        description: "Create a new issue for this project.",
        fields,
        noun: "issue",
      }}
      submitting={issueCreate.isSubmitting}
      title={title}
      values={{
        ...extraValues,
        [IssueCreationFieldId.LinkedArtifacts]: linked,
        [IssueCreationFieldId.Project]: scope.projectId,
        [IssueCreationFieldId.Repository]: values.repository,
        [IssueCreationFieldId.Team]: scope.teamId,
      }}
    />
  );
}

type IssueCreationValues = {
  status: IssueStatus;
  priority: Priority | null;
  repository: string | null;
};

function startingState(draft: IssueCreationDraft | undefined): {
  title: string;
  body: string;
  values: IssueCreationValues;
} {
  return {
    body: draft?.body ?? "",
    title: draft?.title ?? "",
    values: {
      priority: draft?.priority ?? null,
      repository: draft?.repository ?? null,
      status: draft?.status ?? IssueStatus.Backlog,
    },
  };
}

const NO_LINKED_IDS: readonly string[] = [];
const NO_LINKED_ARTIFACTS = { ids: NO_LINKED_IDS, projectId: null };

function withLaunchParent(
  projectArtifacts: IssueCreationChoices["linkableArtifacts"],
  parent: IssueCreationDialogProps["parentIssue"]
) {
  return parent && !projectArtifacts.some(({ id }) => id === parent.id)
    ? [parent, ...projectArtifacts]
    : projectArtifacts;
}

function stillOffered(
  latched: IssueScope | null,
  draft: IssueCreationDraft | undefined,
  projects: readonly { id: string }[] | undefined
): latched is IssueScope {
  if (latched === null) {
    return false;
  }
  if (launchNamedScope(draft) || latched.projectId === null) {
    return true;
  }
  return (projects ?? []).some((project) => project.id === latched.projectId);
}

function launchNamedScope(draft: IssueCreationDraft | undefined): boolean {
  return Boolean(draft?.projectId || draft?.teamId);
}

import { ApiKeyScope } from "./api-key.ts";

export const ArtifactBulkAction = {
  ChangeFavorite: "change_favorite",
  ChangeStatus: "change_status",
  ChangePriority: "change_priority",
  AddTag: "add_tag",
  RemoveTag: "remove_tag",
  ChangeOwner: "change_owner",
  ChangeProject: "change_project",
  Delete: "delete",
} as const;
export type ArtifactBulkAction =
  (typeof ArtifactBulkAction)[keyof typeof ArtifactBulkAction];

export const ArtifactBulkKind = {
  Project: "project",
  Document: "document",
  Issue: "issue",
  Session: "session",
  Branch: "branch",
  Deployment: "deployment",
} as const;
export type ArtifactBulkKind =
  (typeof ArtifactBulkKind)[keyof typeof ArtifactBulkKind];

export const ARTIFACT_BULK_ACTION_KINDS = {
  [ArtifactBulkAction.ChangeFavorite]: {
    [ArtifactBulkKind.Project]: true,
    [ArtifactBulkKind.Document]: true,
    [ArtifactBulkKind.Issue]: true,
    [ArtifactBulkKind.Session]: true,
    [ArtifactBulkKind.Branch]: true,
    [ArtifactBulkKind.Deployment]: true,
  },
  [ArtifactBulkAction.ChangeStatus]: {
    [ArtifactBulkKind.Project]: true,
    [ArtifactBulkKind.Document]: true,
    [ArtifactBulkKind.Issue]: true,
    [ArtifactBulkKind.Session]: false,
    [ArtifactBulkKind.Branch]: false,
    [ArtifactBulkKind.Deployment]: false,
  },
  [ArtifactBulkAction.ChangePriority]: {
    [ArtifactBulkKind.Project]: true,
    [ArtifactBulkKind.Document]: true,
    [ArtifactBulkKind.Issue]: true,
    [ArtifactBulkKind.Session]: true,
    [ArtifactBulkKind.Branch]: true,
    [ArtifactBulkKind.Deployment]: false,
  },
  [ArtifactBulkAction.AddTag]: {
    [ArtifactBulkKind.Project]: false,
    [ArtifactBulkKind.Document]: true,
    [ArtifactBulkKind.Issue]: true,
    [ArtifactBulkKind.Session]: true,
    [ArtifactBulkKind.Branch]: true,
    [ArtifactBulkKind.Deployment]: true,
  },
  [ArtifactBulkAction.RemoveTag]: {
    [ArtifactBulkKind.Project]: false,
    [ArtifactBulkKind.Document]: true,
    [ArtifactBulkKind.Issue]: true,
    [ArtifactBulkKind.Session]: true,
    [ArtifactBulkKind.Branch]: true,
    [ArtifactBulkKind.Deployment]: true,
  },
  [ArtifactBulkAction.ChangeOwner]: {
    [ArtifactBulkKind.Project]: true,
    [ArtifactBulkKind.Document]: true,
    [ArtifactBulkKind.Issue]: true,
    [ArtifactBulkKind.Session]: false,
    [ArtifactBulkKind.Branch]: false,
    [ArtifactBulkKind.Deployment]: false,
  },
  [ArtifactBulkAction.ChangeProject]: {
    [ArtifactBulkKind.Project]: false,
    [ArtifactBulkKind.Document]: true,
    [ArtifactBulkKind.Issue]: true,
    [ArtifactBulkKind.Session]: true,
    [ArtifactBulkKind.Branch]: true,
    [ArtifactBulkKind.Deployment]: true,
  },
  [ArtifactBulkAction.Delete]: {
    [ArtifactBulkKind.Project]: false,
    [ArtifactBulkKind.Document]: true,
    [ArtifactBulkKind.Issue]: true,
    [ArtifactBulkKind.Session]: false,
    [ArtifactBulkKind.Branch]: false,
    [ArtifactBulkKind.Deployment]: false,
  },
} as const satisfies Record<
  ArtifactBulkAction,
  Record<ArtifactBulkKind, boolean>
>;

export const ARTIFACT_BULK_ACTION_SCOPE = {
  [ArtifactBulkAction.ChangeFavorite]: ApiKeyScope.Write,
  [ArtifactBulkAction.ChangeStatus]: ApiKeyScope.Write,
  [ArtifactBulkAction.ChangePriority]: ApiKeyScope.Write,
  [ArtifactBulkAction.AddTag]: ApiKeyScope.Write,
  [ArtifactBulkAction.RemoveTag]: ApiKeyScope.Write,
  [ArtifactBulkAction.ChangeOwner]: ApiKeyScope.Write,
  [ArtifactBulkAction.ChangeProject]: ApiKeyScope.Write,
  [ArtifactBulkAction.Delete]: ApiKeyScope.Delete,
} as const satisfies Record<ArtifactBulkAction, ApiKeyScope>;

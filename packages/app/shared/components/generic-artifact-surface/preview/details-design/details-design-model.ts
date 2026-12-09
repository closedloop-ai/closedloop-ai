import type {
  ArtifactStatusRawValue,
  ArtifactStatusStructuralReadOnlyReason,
} from "@repo/api/src/types/artifact-status-contract";
import { BranchIdentityAvailability } from "@repo/api/src/types/branch-identity";
import type { Priority } from "@repo/api/src/types/common";
import type { CollaboratorPerson } from "@repo/app/shared/components/collaborators";
import type { ArtifactPrioritySupport } from "@repo/app/shared/lib/artifact-priority-ownership";
import type { ArtifactStatusView } from "@repo/app/shared/lib/artifact-status-view-contract";
import type { ComponentType, ReactNode } from "react";
import type { LinkedArtifactTableGroup } from "../components/artifact-linked-artifacts-table";

export const DetailsSectionId = {
  Core: "core",
  CustomFields: "custom-fields",
  Links: "links",
} as const;
export type DetailsSectionId =
  (typeof DetailsSectionId)[keyof typeof DetailsSectionId];

export const DETAILS_SECTION_TITLES: Readonly<
  Record<Exclude<DetailsSectionId, "core">, string>
> = {
  "custom-fields": "Custom fields",
  links: "Linked artifacts",
};

export const DetailsFieldId = {
  AgentRole: "agent-role",
  Assignee: "assignee",
  Autonomy: "autonomy",
  Branch: "branch",
  CacheReadTokens: "cache-read-tokens",
  CacheWriteTokens: "cache-write-tokens",
  Changes: "changes",
  ChecksStatus: "checks-status",
  Collaborators: "collaborators",
  CommitCount: "commit-count",
  Cost: "cost",
  CreatedAt: "created-at",
  CreatedBy: "created-by",
  DueDate: "due-date",
  Duration: "duration",
  ErrorCount: "error-count",
  FirstSkill: "first-skill",
  Harness: "harness",
  InputTokens: "input-tokens",
  IssueId: "issue-id",
  LastActive: "last-active",
  LinkedArtifacts: "linked-artifacts",
  LinkedSessions: "linked-sessions",
  LocPerDollar: "loc-per-dollar",
  Model: "model",
  Name: "name",
  OtherRepositories: "other-repositories",
  OutputTokens: "output-tokens",
  Owner: "owner",
  Parent: "parent",
  Priority: "priority",
  Project: "project",
  PullRequests: "pull-requests",
  Repository: "repository",
  SessionId: "session-id",
  Slug: "slug",
  Started: "started",
  Status: "status",
  SubagentCount: "subagent-count",
  Sync: "sync",
  Tags: "tags",
  Thread: "thread",
  ToolUseCount: "tool-use-count",
  Updated: "updated",
} as const;
export type DetailsFieldId =
  (typeof DetailsFieldId)[keyof typeof DetailsFieldId];

export type DetailsPeopleAvailability = BranchIdentityAvailability;

export type DetailsFieldValue =
  | { kind: "text"; mono?: boolean; text: string }
  | {
      kind: "status";
      reason?: ArtifactStatusStructuralReadOnlyReason;
      allowedTargets?: readonly ArtifactStatusRawValue[];
      view: ArtifactStatusView;
    }
  | {
      kind: "priority";
      priority: Priority | null;
      support: ArtifactPrioritySupport;
    }
  | {
      avatarUrl?: string;
      choices: readonly string[];
      kind: "person";
      name: string;
    }
  | {
      availability?: DetailsPeopleAvailability;
      kind: "people";
      people: readonly CollaboratorPerson[];
    }
  | { kind: "tags"; tags: readonly string[] }
  | { date: string | null; kind: "date" }
  | { additions: number; deletions: number; kind: "changes" }
  | { empty?: boolean; kind: "custom"; render: () => ReactNode };

export type DetailsSelfSavingValue = {
  empty: boolean;
  fill?: boolean;
  kind: "self-saving";
  render: (editable: boolean) => ReactNode;
};

export type DetailsRowValue = DetailsFieldValue | DetailsSelfSavingValue;

export const DetailsReadOnlyKind = {
  NotEditable: "not-editable",
  DesktopOffline: "desktop-offline",
  NoPermission: "no-permission",
} as const;
export type DetailsReadOnlyKind =
  (typeof DetailsReadOnlyKind)[keyof typeof DetailsReadOnlyKind];

export type DetailsReadOnlyReason =
  | { kind: DetailsReadOnlyKind; text: string }
  | { kind: typeof DetailsReadOnlyKind.NotEditable; text?: undefined };

const DETAILS_READ_ONLY_VALUE_KINDS = ["changes", "custom", "people"] as const;
export type DetailsReadOnlyValueKind =
  (typeof DETAILS_READ_ONLY_VALUE_KINDS)[number];
export type DetailsReadOnlyValue = Extract<
  DetailsFieldValue,
  { kind: DetailsReadOnlyValueKind }
>;

export function isReadOnlyOnlyValue(
  value: DetailsFieldValue
): value is DetailsReadOnlyValue {
  return DETAILS_READ_ONLY_VALUE_KINDS.some((kind) => kind === value.kind);
}
export type DetailsEditableValue = Exclude<
  DetailsFieldValue,
  { kind: DetailsReadOnlyValueKind }
>;

export type DetailsFieldEdit =
  | { mode: "read-only"; reason?: DetailsReadOnlyReason }
  | { mode: "editable"; onSave: (next: DetailsFieldValue) => Promise<void> };

export type DetailsSelfSavingEdit =
  | { mode: "read-only"; reason?: DetailsReadOnlyReason }
  | { mode: "self-saving" };

type DetailsFieldBase<Id extends string> = {
  id: Id;
  label: string;
};

export type DetailsField<Id extends string = string> = DetailsFieldBase<Id> &
  (
    | {
        edit: {
          mode: "read-only";
          reason?: DetailsReadOnlyReason & {
            kind: typeof DetailsReadOnlyKind.NotEditable;
          };
        };
        value: DetailsReadOnlyValue;
      }
    | { edit: DetailsFieldEdit; value: DetailsEditableValue }
    | { edit: DetailsSelfSavingEdit; value: DetailsSelfSavingValue }
  );

export type DetailsEditableField<Id extends string = string> = Extract<
  DetailsField<Id>,
  { value: DetailsEditableValue }
>;

function isEditableField<Id extends string>(
  field: DetailsField<Id>
): field is DetailsEditableField<Id> {
  return field.edit.mode === "editable";
}

export type DetailsSelfSavingField<Id extends string = string> = Extract<
  DetailsField<Id>,
  { value: DetailsSelfSavingValue }
>;

export function isSelfSavingField<Id extends string>(
  field: DetailsField<Id>
): field is DetailsSelfSavingField<Id> {
  return field.value.kind === "self-saving";
}

export type DetailsConfig = {
  core: readonly DetailsField<DetailsFieldId>[];
  customFields: readonly DetailsField[];
  linkRows: readonly DetailsField<DetailsFieldId>[];
  linked: readonly LinkedArtifactTableGroup[];
  linkedUnavailable?: string;
  viewerReasons: Readonly<
    Record<Exclude<DetailsReadOnlyKind, "not-editable">, string>
  >;
  saveErrorLabel: string;
  readOnlyName: (label: string, reason: string) => string;
};

export type DetailsPriorityEditorProps = {
  mutationActivity: boolean;
  onSelect: (priority: Priority | null) => void;
  priority: string | null;
  support: ArtifactPrioritySupport;
};
export type DetailsPriorityEditor = ComponentType<DetailsPriorityEditorProps>;

export type DetailsDesignHost = {
  artifact: (slug: string) => string | null;
  branch: (branchId: string) => string;
  pullRequest: (num: number, repositoryFullName: string) => string | null;
  sessionCost: () => ReactNode;
};

export const DetailsAvailability = {
  CanEdit: "can-edit",
  Offline: DetailsReadOnlyKind.DesktopOffline,
  NoPermission: DetailsReadOnlyKind.NoPermission,
} as const;
export type DetailsAvailability =
  (typeof DetailsAvailability)[keyof typeof DetailsAvailability];

export function isDetailsValueEmpty(value: DetailsRowValue): boolean {
  switch (value.kind) {
    case "text":
      return value.text.trim() === "";
    case "tags":
      return value.tags.length === 0;
    case "people":
      return (
        value.people.length === 0 &&
        (value.availability ?? BranchIdentityAvailability.Complete) ===
          BranchIdentityAvailability.Complete
      );
    case "date":
      return value.date === null;
    case "priority":
      return value.priority === null;
    case "person":
      return value.name.trim() === "";
    case "custom":
      return value.empty === true;
    case "self-saving":
      return value.empty;
    case "changes":
    case "status":
      return false;
    default: {
      const unhandled: never = value;
      return unhandled;
    }
  }
}

export function forViewer(
  config: DetailsConfig,
  availability: DetailsAvailability
): DetailsConfig {
  if (availability === DetailsAvailability.CanEdit) {
    return config;
  }
  const reason: DetailsReadOnlyReason = {
    kind: availability,
    text: config.viewerReasons[availability],
  };
  const lock = <Id extends string>(
    field: DetailsField<Id>
  ): DetailsField<Id> => {
    if (isSelfSavingField(field)) {
      return field.edit.mode === "self-saving"
        ? { ...field, edit: { mode: "read-only", reason } }
        : field;
    }
    return isEditableField(field)
      ? { ...field, edit: { mode: "read-only", reason } }
      : field;
  };
  return {
    ...config,
    core: config.core.map(lock),
    customFields: config.customFields.map(lock),
    linkRows: config.linkRows.map(lock),
  };
}

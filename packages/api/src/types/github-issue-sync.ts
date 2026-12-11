import { z } from "zod";
import type { BranchAssociatedPullRequestCollection } from "./branch-associated-pull-request.ts";
import { gitHubIssueStatusMappingsSchema } from "./github-issue-status-mapping.ts";
import { pullRequestLabelSpecValidator } from "./pull-request-label.ts";

export const GitHubIssueSyncState = {
  Disabled: "disabled",
  Pending: "pending",
  Syncing: "syncing",
  Current: "current",
  Conflict: "conflict",
  Failed: "failed",
  Unavailable: "unavailable",
} as const;
export type GitHubIssueSyncState =
  (typeof GitHubIssueSyncState)[keyof typeof GitHubIssueSyncState];

export const gitHubIssueSyncSettingsSchema = z
  .object({
    enabled: z.boolean(),
    statusMappings: gitHubIssueStatusMappingsSchema.optional(),
    projectTeamId: z.uuid().optional(),
    mirrorProjects: z.literal(true).default(true),
  })
  .strict();
export type GitHubIssueSyncSettings = z.infer<
  typeof gitHubIssueSyncSettingsSchema
>;

export const gitHubIssueSyncStateSchema = z.enum(GitHubIssueSyncState);

export const gitHubIssueSyncRepositorySchema = z.object({
  repositoryId: z.string().min(1),
  repositoryFullName: z.string().min(1),
  state: gitHubIssueSyncStateSchema,
  importedIssues: z.number().int().nonnegative().safe(),
  importedProjects: z.number().int().nonnegative().safe(),
  pendingOperations: z.number().int().nonnegative().safe(),
  lastSyncedAt: z.iso.datetime().optional(),
  lastError: z.string().optional(),
});
export type GitHubIssueSyncRepository = z.infer<
  typeof gitHubIssueSyncRepositorySchema
>;

export const gitHubIssueSyncStatusSchema = z.object({
  settings: gitHubIssueSyncSettingsSchema,
  state: gitHubIssueSyncStateSchema,
  repositories: z.array(gitHubIssueSyncRepositorySchema),
});
export type GitHubIssueSyncStatus = z.infer<typeof gitHubIssueSyncStatusSchema>;

export const gitHubIssueSourceSchema = z.object({
  host: z.string().min(1),
  nodeId: z.string().min(1),
  repositoryId: z.string().min(1),
  repositoryFullName: z.string().min(1),
  number: z.number().int().positive().safe(),
  issueState: z.enum({ Open: "open", Closed: "closed" }).optional(),
  stateReason: z.string().nullable().optional(),
  providerMetadata: z.record(z.string(), z.json()).optional(),
  providerRelations: z.record(z.string(), z.json()).optional(),
  url: z.url(),
  projectIds: z.array(z.uuid()),
  projects: z
    .array(
      z.object({ id: z.uuid(), name: z.string(), teamId: z.uuid().optional() })
    )
    .optional(),
  projectsComplete: z.boolean().optional(),
  state: gitHubIssueSyncStateSchema,
});
export type GitHubIssueSource = z.infer<typeof gitHubIssueSourceSchema>;

export const gitHubProjectSourceSchema = z.object({
  host: z.string().min(1),
  nodeId: z.string().min(1),
  projectId: z.uuid(),
  ownerId: z.string().min(1),
  providerMetadata: z.record(z.string(), z.json()).optional(),
  url: z.url(),
  state: gitHubIssueSyncStateSchema,
});
export type GitHubProjectSource = z.infer<typeof gitHubProjectSourceSchema>;

export const GitHubSyncSubjectKind = {
  Issue: "issue",
  Project: "project",
} as const;
export type GitHubSyncSubjectKind =
  (typeof GitHubSyncSubjectKind)[keyof typeof GitHubSyncSubjectKind];
export const GitHubSyncConflictChoice = {
  Local: "local",
  Github: "github",
} as const;
export type GitHubSyncConflictChoice =
  (typeof GitHubSyncConflictChoice)[keyof typeof GitHubSyncConflictChoice];
export const gitHubSyncConflictSchema = z.object({
  kind: z.enum(GitHubSyncSubjectKind),
  id: z.uuid(),
  revision: z.string().min(1),
  fields: z.record(
    z.string(),
    z.object({
      local: z.json().optional(),
      remote: z.json().optional(),
      label: z.string().optional(),
      reason: z.string().optional(),
    })
  ),
});
export type GitHubSyncConflict = z.infer<typeof gitHubSyncConflictSchema>;
export const gitHubSyncConflictResolutionSchema = z
  .object({
    expectedRevision: z.string().min(1),
    choices: z.record(z.string(), z.enum(GitHubSyncConflictChoice)),
  })
  .strict();
export type GitHubSyncConflictResolution = z.infer<
  typeof gitHubSyncConflictResolutionSchema
>;

export const gitHubSyncCapabilitiesSchema = z.object({
  kind: z.enum(GitHubSyncSubjectKind),
  id: z.uuid(),
  enabled: z.boolean(),
  userGrant: z.object({
    available: z.boolean(),
    reason: z.string().optional(),
  }),
  actions: z.record(
    z.string(),
    z.object({ canQueue: z.boolean(), reason: z.string().optional() })
  ),
});
export type GitHubSyncCapabilities = z.infer<
  typeof gitHubSyncCapabilitiesSchema
>;

export const GitHubIssueRelationLane = {
  ClosingPullRequests: "closingPullRequests",
  LinkedBranches: "linkedBranches",
  Timeline: "timeline",
} as const;
export type GitHubIssueRelationLane =
  (typeof GitHubIssueRelationLane)[keyof typeof GitHubIssueRelationLane];
export const gitHubIssueRelationPageSchema = z.object({
  nodes: z.array(z.record(z.string(), z.json())),
  complete: z.boolean(),
  unavailableReason: z.string().optional(),
  projected: z.boolean().optional(),
  unresolvedNodeIds: z.array(z.string().min(1)).optional(),
});
export const gitHubIssueRelationsSchema = z.object({
  hierarchy: z.lazy(() => gitHubIssueHierarchySchema).optional(),
  closingPullRequests: gitHubIssueRelationPageSchema.optional(),
  linkedBranches: gitHubIssueRelationPageSchema.optional(),
  timeline: gitHubIssueRelationPageSchema.optional(),
});
export type GitHubIssueRelations = z.infer<typeof gitHubIssueRelationsSchema>;
export const gitHubIssuePullRequestMutationSchema = z
  .object({
    pullRequestDetailId: z.uuid(),
    attached: z.boolean(),
  })
  .strict();
export type GitHubIssuePullRequestMutation = z.infer<
  typeof gitHubIssuePullRequestMutationSchema
>;

export const GitHubProjectCustomFieldType = {
  Text: "TEXT",
  Number: "NUMBER",
  Date: "DATE",
  SingleSelect: "SINGLE_SELECT",
  MultiSelect: "MULTI_SELECT",
  Iteration: "ITERATION",
} as const;
export type GitHubProjectCustomFieldType =
  (typeof GitHubProjectCustomFieldType)[keyof typeof GitHubProjectCustomFieldType];
const gitHubProjectSelectOptionSchema = z
  .object({
    id: z.string().min(1).optional(),
    name: z.string().min(1),
    description: z.string(),
    color: z.enum({
      Gray: "GRAY",
      Blue: "BLUE",
      Green: "GREEN",
      Yellow: "YELLOW",
      Orange: "ORANGE",
      Red: "RED",
      Pink: "PINK",
      Purple: "PURPLE",
    }),
  })
  .strict();
export const gitHubProjectFieldConfigurationSchema = z
  .object({
    singleSelectOptions: z.array(gitHubProjectSelectOptionSchema).optional(),
    multiSelectOptions: z.array(gitHubProjectSelectOptionSchema).optional(),
    iterationConfiguration: z
      .object({
        duration: z.number().int().positive().safe(),
        startDate: z.iso.date(),
        iterations: z.array(
          z
            .object({
              id: z.string().min(1).optional(),
              title: z.string(),
              duration: z.number().int().positive().safe(),
              startDate: z.iso.date(),
            })
            .strict()
        ),
      })
      .strict()
      .optional(),
  })
  .strict();
export type GitHubProjectFieldConfiguration = z.infer<
  typeof gitHubProjectFieldConfigurationSchema
>;
export const gitHubProjectFieldValueSchema = z.union([
  z.object({ text: z.string() }).strict(),
  z.object({ number: z.number().finite() }).strict(),
  z.object({ date: z.iso.date() }).strict(),
  z.object({ singleSelectOptionId: z.string().min(1) }).strict(),
  z.object({ iterationId: z.string().min(1) }).strict(),
  z.object({ multiSelectOptionIds: z.array(z.string().min(1)) }).strict(),
]);
export type GitHubProjectFieldValue = z.infer<
  typeof gitHubProjectFieldValueSchema
>;

export const GitHubProjectCommandKind = {
  Create: "create",
  Membership: "membership",
  SetFieldValue: "set_field_value",
  ClearFieldValue: "clear_field_value",
  CreateField: "create_field",
  UpdateField: "update_field",
  DeleteField: "delete_field",
} as const;
export type GitHubProjectCommandKind =
  (typeof GitHubProjectCommandKind)[keyof typeof GitHubProjectCommandKind];
const gitHubProjectCommandBase = z.object({ projectId: z.uuid() });
export const gitHubProjectCommandSchema = z.discriminatedUnion("kind", [
  gitHubProjectCommandBase.extend({
    kind: z.literal(GitHubProjectCommandKind.Create),
    repositoryId: z.uuid(),
    ownerId: z.string().min(1),
  }),
  gitHubProjectCommandBase.extend({
    kind: z.literal(GitHubProjectCommandKind.Membership),
    primary: z.boolean().optional(),
    artifactId: z.uuid(),
    present: z.boolean(),
  }),
  gitHubProjectCommandBase.extend({
    kind: z.literal(GitHubProjectCommandKind.SetFieldValue),
    itemId: z.string().min(1),
    fieldId: z.string().min(1),
    value: gitHubProjectFieldValueSchema,
  }),
  gitHubProjectCommandBase.extend({
    kind: z.literal(GitHubProjectCommandKind.ClearFieldValue),
    itemId: z.string().min(1),
    fieldId: z.string().min(1),
  }),
  gitHubProjectCommandBase.extend({
    kind: z.literal(GitHubProjectCommandKind.CreateField),
    nativeFieldId: z.uuid().optional(),
    name: z.string().min(1),
    dataType: z.enum(GitHubProjectCustomFieldType),
    configuration: gitHubProjectFieldConfigurationSchema.optional(),
  }),
  gitHubProjectCommandBase.extend({
    kind: z.literal(GitHubProjectCommandKind.UpdateField),
    fieldId: z.string().min(1),
    name: z.string().min(1).optional(),
    configuration: gitHubProjectFieldConfigurationSchema.optional(),
  }),
  gitHubProjectCommandBase.extend({
    kind: z.literal(GitHubProjectCommandKind.DeleteField),
    fieldId: z.string().min(1),
  }),
]);
export type GitHubProjectCommand = z.infer<typeof gitHubProjectCommandSchema>;

export const gitHubIssuePublishSchema = z
  .object({
    artifactId: z.uuid(),
    repositoryId: z.uuid(),
    issueNumber: z.number().int().positive().safe().optional(),
  })
  .strict();
export type GitHubIssuePublish = z.infer<typeof gitHubIssuePublishSchema>;

export const GitHubIssueHierarchyLane = {
  Parent: "parent",
  DuplicateOf: "duplicateOf",
  SubIssues: "subIssues",
  BlockedBy: "blockedBy",
  Blocking: "blocking",
  Related: "related",
  Timeline: "timeline",
} as const;
export type GitHubIssueHierarchyLane =
  (typeof GitHubIssueHierarchyLane)[keyof typeof GitHubIssueHierarchyLane];
export const gitHubIssueHierarchySchema = z.object({
  state: gitHubIssueSyncStateSchema.optional(),
  parent: gitHubIssueRelationPageSchema.optional(),
  duplicateOf: gitHubIssueRelationPageSchema.optional(),
  subIssues: gitHubIssueRelationPageSchema.optional(),
  blockedBy: gitHubIssueRelationPageSchema.optional(),
  blocking: gitHubIssueRelationPageSchema.optional(),
  related: gitHubIssueRelationPageSchema.optional(),
  timeline: gitHubIssueRelationPageSchema.optional(),
  nativeIds: z.record(z.string(), z.uuid()).optional(),
});
export type GitHubIssueHierarchy = z.infer<typeof gitHubIssueHierarchySchema>;
export const GitHubIssueMetadataOptionsLane = {
  Milestones: "milestones",
  IssueTypes: "issueTypes",
  Labels: "labels",
} as const;
export type GitHubIssueMetadataOptionsLane =
  (typeof GitHubIssueMetadataOptionsLane)[keyof typeof GitHubIssueMetadataOptionsLane];
export const GitHubIssueMetadataCommandKind = {
  SetMilestone: "set_milestone",
  SetType: "set_type",
  UpdateLabel: "update_label",
  Parent: "parent",
  BlockedBy: "blocked_by",
  Duplicate: "duplicate",
  Related: "related",
} as const;
export type GitHubIssueMetadataCommandKind =
  (typeof GitHubIssueMetadataCommandKind)[keyof typeof GitHubIssueMetadataCommandKind];
const gitHubIssueMetadataBase = z.object({ artifactId: z.uuid() });
export const gitHubIssueMetadataCommandSchema = z.discriminatedUnion("kind", [
  gitHubIssueMetadataBase.extend({
    kind: z.literal(GitHubIssueMetadataCommandKind.SetMilestone),
    milestoneNumber: z.number().int().positive().safe().nullable(),
  }),
  gitHubIssueMetadataBase.extend({
    kind: z.literal(GitHubIssueMetadataCommandKind.SetType),
    issueType: z.string().min(1).nullable(),
  }),
  gitHubIssueMetadataBase.extend({
    kind: z.literal(GitHubIssueMetadataCommandKind.UpdateLabel),
    labelId: z.number().int().positive().safe(),
    definition: pullRequestLabelSpecValidator,
  }),
  gitHubIssueMetadataBase.extend({
    kind: z.literal(GitHubIssueMetadataCommandKind.Parent),
    relatedArtifactId: z.uuid(),
    present: z.boolean(),
  }),
  gitHubIssueMetadataBase.extend({
    kind: z.literal(GitHubIssueMetadataCommandKind.BlockedBy),
    relatedArtifactId: z.uuid(),
    present: z.boolean(),
  }),
  gitHubIssueMetadataBase.extend({
    kind: z.literal(GitHubIssueMetadataCommandKind.Duplicate),
    relatedArtifactId: z.uuid(),
    present: z.boolean(),
  }),
  gitHubIssueMetadataBase.extend({
    kind: z.literal(GitHubIssueMetadataCommandKind.Related),
    relatedArtifactId: z.uuid(),
    present: z.boolean(),
  }),
]);
export type GitHubIssueMetadataCommand = z.infer<
  typeof gitHubIssueMetadataCommandSchema
>;

export type GitHubIssuePullRequestCandidates = {
  collection: BranchAssociatedPullRequestCollection;
  nativeIds: Record<string, string>;
  hasMore: boolean;
  nextCursor?: string;
};

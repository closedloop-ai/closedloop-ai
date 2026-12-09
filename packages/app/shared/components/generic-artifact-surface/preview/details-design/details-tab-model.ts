import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab";
import type {
  ArtifactLinkedRecord,
  LinkedArtifactTableGroup,
  LinkedArtifactTableRow,
} from "../components/artifact-linked-artifacts-table";
import {
  LINKED_ARTIFACT_GROUP_ORDER,
  LINKED_ARTIFACT_ISSUES_GROUP,
  linkedArtifactGroupHeading,
} from "../components/linked-artifact-groups";
import {
  DetailsAvailability,
  type DetailsConfig,
  type DetailsField,
  DetailsFieldId,
  type DetailsReadOnlyReason,
} from "./details-design-model";

/**
 * ISS-12252, the Details tab. Production's Session and Branch Details tabs
 * draw it since ISS-12412 (`shippedDetailsTabConfig`).
 *
 * The same rows as the shipped Details model (`DetailsConfig`, ISS-12197's
 * fields), laid out from the Details tab requirements meeting (Kerensa, Nerys, Ottilie, 2026-10-07):
 *
 * - Every attribute of the artifact, grouped into sections, in the order
 *   common fields -> the artifact type's fields -> custom fields, with
 *   Asana's field panel as the model.
 * - Editability is shown the Asana way: every value is assumed editable, and
 *   the hover background and pointer cursor are the only cues. No pencil, no
 *   lock, no badge.
 * - Associated artifacts is a read-only list of direct links, one section per
 *   type (ISS-12403), with Status and Assignee columns and no relationship
 *   column (ISS-14863); an artifact may have several parents.
 * - No version history and no activity: version history is a dropdown on
 *   the canvas, and Activity is its own tab.
 */

export const DetailsTabFieldId = {
  ...DetailsFieldId,

  CacheWriteTtl: "cache-write-ttl",
  LinesChanged: "lines-changed",
  Sync: "sync",
  ContextWindow: "context-window",
  LatestTurnTokens: "latest-turn-tokens",
  PromptSource: "prompt-source",
  RateLimitPrimary: "rate-limit-primary",
  RateLimitSecondary: "rate-limit-secondary",
  SteerCount: "steer-count",
  TurnCount: "turn-count",

  BaseBranch: "base-branch",
  FilesChanged: "files-changed",
  HeadSha: "head-sha",
  IdleTime: "idle-time",
  LeadTime: "lead-time",
  MergeCommit: "merge-commit",
  Origin: "origin",
  PrMergedAt: "pr-merged-at",
  PrOpenedAt: "pr-opened-at",
  ReviewDecision: "review-decision",
  Reviewers: "reviewers",

  CurrentVersion: "current-version",

  ClosedReason: "closed-reason",
  ExternalLinks: "external-links",
  IssueStatus: "issue-status",
  ParentIssue: "parent-issue",
  SubIssues: "sub-issues",

  AllowedTools: "allowed-tools",
  ComponentType: "component-type",
  Format: "format",
  MaxConcurrency: "max-concurrency",
  Orchestrates: "orchestrates",
  ServerAuth: "server-auth",
  ServerHealth: "server-health",
  ServerUrl: "server-url",
  Source: "source",
} as const;
export type DetailsTabFieldId =
  (typeof DetailsTabFieldId)[keyof typeof DetailsTabFieldId];

export const DetailsRelationship = {
  Parent: "parent",
  Child: "child",
  BlockedBy: "blocked-by",
  Blocking: "blocking",
  Related: "related",
} as const;
export type DetailsRelationship =
  (typeof DetailsRelationship)[keyof typeof DetailsRelationship];

/** The list's order; the list no longer draws the words (ISS-14863). */
const RELATIONSHIP_ORDER: readonly DetailsRelationship[] = [
  DetailsRelationship.Parent,
  DetailsRelationship.Child,
  DetailsRelationship.BlockedBy,
  DetailsRelationship.Blocking,
  DetailsRelationship.Related,
];

export const DetailsLinkType = {
  Produces: "PRODUCES",
  Blocks: "BLOCKS",
  RelatesTo: "RELATES_TO",
} as const;
export type DetailsLinkType =
  (typeof DetailsLinkType)[keyof typeof DetailsLinkType];

export const DetailsLinkEnd = {
  Source: "source",
  Target: "target",
} as const;
export type DetailsLinkEnd =
  (typeof DetailsLinkEnd)[keyof typeof DetailsLinkEnd];

export function detailsRelationship(
  linkType: DetailsLinkType,
  end: DetailsLinkEnd
): DetailsRelationship {
  switch (linkType) {
    case DetailsLinkType.Produces:
      return end === DetailsLinkEnd.Target
        ? DetailsRelationship.Parent
        : DetailsRelationship.Child;
    case DetailsLinkType.Blocks:
      return end === DetailsLinkEnd.Target
        ? DetailsRelationship.BlockedBy
        : DetailsRelationship.Blocking;
    case DetailsLinkType.RelatesTo:
      return DetailsRelationship.Related;
    default: {
      const unhandled: never = linkType;
      return unhandled;
    }
  }
}

/**
 * One direct link, as the Associated artifacts list draws it. The relationship
 * orders the rows and finds the parents; the list does not draw it
 * (ISS-14863).
 */
export type DetailsAssociatedRecord = Omit<
  ArtifactLinkedRecord,
  "relationship"
> &
  Pick<LinkedArtifactTableRow, "assignee" | "status" | "statusView"> & {
    href: string | null;
    relationship: DetailsRelationship;
  };

export function sortAssociated(
  records: readonly DetailsAssociatedRecord[]
): DetailsAssociatedRecord[] {
  return [...records].sort(
    (a, b) =>
      RELATIONSHIP_ORDER.indexOf(a.relationship) -
      RELATIONSHIP_ORDER.indexOf(b.relationship)
  );
}

const ASSOCIATED_RECORD_TYPES: Readonly<Record<string, readonly string[]>> = {
  [ArtifactType.Document]: ["Document"],
  [ArtifactType.Session]: ["Session"],
  [LINKED_ARTIFACT_ISSUES_GROUP.key]: ["Issue"],
  [ArtifactType.Branch]: ["Branch", "Pull request"],
};
const ASSOCIATED_GROUPS = LINKED_ARTIFACT_GROUP_ORDER.flatMap((key) => {
  const types = ASSOCIATED_RECORD_TYPES[key];
  return types
    ? [{ heading: linkedArtifactGroupHeading(key), key, types }]
    : [];
});

export function associatedTableGroups(
  records: readonly DetailsAssociatedRecord[]
): LinkedArtifactTableGroup[] {
  const sorted = sortAssociated(records);
  const known = new Set(ASSOCIATED_GROUPS.flatMap((group) => group.types));
  const others = [
    ...new Set(
      sorted.map((record) => record.type).filter((type) => !known.has(type))
    ),
  ].sort((a, b) => a.localeCompare(b));
  const groups = [
    ...ASSOCIATED_GROUPS,
    ...others.map((type) => ({ heading: type, key: type, types: [type] })),
  ];
  return groups
    .map((group) => ({
      heading: group.heading,
      key: group.key,
      rows: sorted
        .filter((record) => group.types.includes(record.type))
        .map(
          (record): LinkedArtifactTableRow => ({
            assignee: record.assignee,
            href: record.href,
            icon: record.icon,
            key: `${record.slug}:${record.relationship}`,
            name: record.name,
            slug: record.slug,
            status: record.status,
            statusView: record.statusView,
          })
        ),
    }))
    .filter((group) => group.rows.length > 0);
}

export type DetailsTabGroup = {
  id: string;
  title: string;
  fieldIds: readonly string[];
};

export const DetailsTabGroupId = {
  ArtifactDetails: "artifact-details",
  AgentDetails: "agent-details",
  CustomFields: "custom-fields",
  Associated: "associated",
} as const;

export function detailsTabGroupSelector(id: DetailsTabGroupId): string {
  return `[data-details-group="${id}"]`;
}
export type DetailsTabGroupId =
  (typeof DetailsTabGroupId)[keyof typeof DetailsTabGroupId];

export const DETAILS_TAB_FIELD_GROUPS_SELECTOR = `[data-details-group]:not(${detailsTabGroupSelector(DetailsTabGroupId.CustomFields)}):not(${detailsTabGroupSelector(DetailsTabGroupId.Associated)})`;

export const DETAILS_TAB_COMMON_GROUP: DetailsTabGroup = {
  id: DetailsTabGroupId.ArtifactDetails,
  title: "Artifact details",
  fieldIds: [
    DetailsTabFieldId.Name,
    DetailsTabFieldId.Slug,
    DetailsTabFieldId.IssueId,
    DetailsTabFieldId.Owner,
    DetailsTabFieldId.Collaborators,
    DetailsTabFieldId.Status,
    DetailsTabFieldId.Priority,
    DetailsTabFieldId.DueDate,
    DetailsTabFieldId.CreatedAt,
    DetailsTabFieldId.CreatedBy,
    DetailsTabFieldId.Updated,
    DetailsTabFieldId.Project,
    DetailsTabFieldId.Parent,
    DetailsTabFieldId.Tags,
  ],
};

export const DetailsTabArtifactType = {
  Session: "session",
  Branch: "branch",
  Document: "document",
  Issue: "issue",
  Agent: "agent",
} as const;
export type DetailsTabArtifactType =
  (typeof DetailsTabArtifactType)[keyof typeof DetailsTabArtifactType];

const F = DetailsTabFieldId;

export const DETAILS_TAB_AGENT_DETAILS_TITLE =
  ARTIFACT_DETAIL_TAB_LABELS[ArtifactDetailTab.Details];

export const DETAILS_TAB_DOCUMENT_DETAILS_TITLE = "Document details";

export const DETAILS_TAB_TYPE_GROUPS: Readonly<
  Record<DetailsTabArtifactType, readonly DetailsTabGroup[]>
> = {
  session: [
    {
      id: "session-details",
      title: "Session details",
      fieldIds: [
        F.SessionId,
        F.Autonomy,
        F.Harness,
        F.Model,
        F.Repository,
        F.OtherRepositories,

        F.Thread,
        F.AgentRole,
        F.FirstSkill,
        F.PromptSource,
        F.Sync,
        F.Started,
        F.LastActive,
        F.Duration,
        F.InputTokens,
        F.OutputTokens,
        F.CacheReadTokens,
        F.CacheWriteTokens,
        F.CacheWriteTtl,
        F.Cost,
        F.LocPerDollar,
        F.TurnCount,
        F.SubagentCount,
        F.ToolUseCount,
        F.SteerCount,
        F.ErrorCount,
        F.ContextWindow,
        F.LatestTurnTokens,
        F.RateLimitPrimary,
        F.RateLimitSecondary,
      ],
    },
  ],
  branch: [
    {
      id: "branch-details",
      title: "Branch details",
      fieldIds: [
        F.Repository,
        F.BaseBranch,
        F.HeadSha,
        F.Origin,
        F.Changes,
        F.FilesChanged,
        F.CommitCount,
        F.PullRequests,
        F.ReviewDecision,
        F.Reviewers,
        F.ChecksStatus,
        F.PrOpenedAt,
        F.PrMergedAt,
        F.MergeCommit,
        F.Cost,
        F.LocPerDollar,
        F.InputTokens,
        F.OutputTokens,
        F.CacheReadTokens,
        F.CacheWriteTokens,
        F.LeadTime,
        F.IdleTime,
      ],
    },
  ],
  document: [
    {
      id: "document-details",
      title: DETAILS_TAB_DOCUMENT_DETAILS_TITLE,
      fieldIds: [F.CurrentVersion],
    },
  ],
  issue: [
    {
      id: "issue-details",
      title: "Issue details",
      fieldIds: [
        F.IssueStatus,
        F.ClosedReason,
        F.ParentIssue,
        F.SubIssues,
        F.Branch,
        F.ExternalLinks,
      ],
    },
  ],

  agent: [
    {
      id: DetailsTabGroupId.AgentDetails,
      title: DETAILS_TAB_AGENT_DETAILS_TITLE,
      fieldIds: [
        F.ComponentType,
        F.Source,
        F.Format,
        F.Model,
        F.AllowedTools,
        F.MaxConcurrency,
        F.Orchestrates,
        F.ServerUrl,
        F.ServerAuth,
        F.ServerHealth,
      ],
    },
  ],
};

export const DETAILS_TAB_LEFT_OUT: Readonly<
  Record<DetailsTabArtifactType, readonly string[]>
> = {
  session: [F.Branch, F.PullRequests, F.LinesChanged],
  branch: [F.LinkedSessions],
  document: [],
  issue: [],
  agent: [],
};

export const DETAILS_TAB_OTHER_GROUP_TITLE = "More";

export type DetailsTabConfig = {
  type: DetailsTabArtifactType;

  base: Omit<DetailsConfig, "core"> & { core: readonly DetailsField[] };

  customFieldsProject: string | null;
};

export function shippedDetailsTabConfig(
  type: DetailsTabArtifactType,
  base: DetailsConfig
): DetailsTabConfig {
  return { type, base, customFieldsProject: null };
}

export type DetailsTabResolvedGroup = {
  id: string;
  title: string;
  fields: DetailsField[];
};

export function groupDetailsTabFields(
  config: DetailsTabConfig
): DetailsTabResolvedGroup[] {
  const groups = [
    {
      ...DETAILS_TAB_COMMON_GROUP,
      fieldIds: DETAILS_TAB_COMMON_FIELD_ORDER[config.type],
    },
    ...DETAILS_TAB_TYPE_GROUPS[config.type],
  ];
  const placed = new Set([
    ...groups.flatMap((group) => group.fieldIds),
    ...DETAILS_TAB_LEFT_OUT[config.type],
  ]);
  const pick = (ids: readonly string[]) =>
    ids.flatMap((id) => config.base.core.filter((field) => field.id === id));
  const resolved = groups.map((group) => ({
    id: group.id,
    title: group.title,
    fields: pick(group.fieldIds),
  }));
  const rest = config.base.core.filter((field) => !placed.has(field.id));
  return rest.length > 0
    ? [
        ...resolved,
        { id: "more", title: DETAILS_TAB_OTHER_GROUP_TITLE, fields: rest },
      ]
    : resolved;
}

export function forDetailsTabViewer(
  config: DetailsTabConfig,
  availability: DetailsAvailability
): DetailsTabConfig {
  if (availability === DetailsAvailability.CanEdit) {
    return config;
  }
  const reason: DetailsReadOnlyReason = {
    kind: availability,
    text: config.base.viewerReasons[availability],
  };
  const lock = (field: DetailsField): DetailsField =>
    field.edit.mode === "editable" || field.edit.mode === "self-saving"
      ? ({ ...field, edit: { mode: "read-only", reason } } as DetailsField)
      : field;
  return {
    ...config,
    base: {
      ...config.base,
      core: config.base.core.map(lock),
      customFields: config.base.customFields.map(lock),
    },
  };
}

const PRD_799_DOCUMENT_FIELD_ORDER: readonly string[] = [
  F.Name,
  F.Slug,
  F.Status,
  F.Owner,
  F.Collaborators,
  F.Priority,
  F.DueDate,
  F.Project,
  F.Tags,
  F.CreatedBy,
  F.CreatedAt,
  F.Updated,
];

export const DETAILS_TAB_COMMON_FIELD_ORDER: Readonly<
  Record<DetailsTabArtifactType, readonly string[]>
> = {
  session: DETAILS_TAB_COMMON_GROUP.fieldIds,
  branch: DETAILS_TAB_COMMON_GROUP.fieldIds,
  document: [
    ...PRD_799_DOCUMENT_FIELD_ORDER,
    ...DETAILS_TAB_COMMON_GROUP.fieldIds.filter(
      (id) => !PRD_799_DOCUMENT_FIELD_ORDER.includes(id)
    ),
  ],
  issue: DETAILS_TAB_COMMON_GROUP.fieldIds,
  agent: DETAILS_TAB_COMMON_GROUP.fieldIds,
};

export type DetailsTabMockedArtifactType = Exclude<
  DetailsTabArtifactType,
  typeof DetailsTabArtifactType.Agent
>;

import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  ArtifactStatusReadOnlyReason,
  ArtifactStatusVocabulary,
} from "@repo/api/src/types/artifact-status-contract";
import { BranchIdentityAvailability } from "@repo/api/src/types/branch-identity";
import type { Priority } from "@repo/api/src/types/common";
import { ISSUE_STATUS_OPTIONS } from "@repo/api/src/types/document";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPrioritySurface,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import { artifactStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import { PRIORITY_COLUMN_LABEL } from "@repo/app/shared/lib/priority-constants";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import { GitPullRequestIcon } from "lucide-react";
import { createElement, type ReactNode } from "react";
import { ArtifactTypeIcons } from "../components/artifact-icons";
import type {
  ArtifactLinkedRecord,
  LinkedArtifactTableGroup,
  LinkedArtifactTableRow,
} from "../components/artifact-linked-artifacts-table";
import {
  type GroupedArtifactType,
  LINKED_ARTIFACT_GROUP_HEADINGS,
  LINKED_ARTIFACT_RELATIONSHIP_LABELS,
  LinkEnd,
} from "../components/linked-artifact-groups";
import {
  CopyCell,
  DateTimeCell,
  DetailsCountCell,
  DurationCell,
  LinkPillCell,
  PillsCell,
} from "./details-design-cells";
import {
  type DetailsConfig,
  type DetailsDesignHost,
  type DetailsEditableValue,
  type DetailsField,
  type DetailsFieldEdit,
  DetailsFieldId,
  type DetailsFieldValue,
  DetailsReadOnlyKind,
  type DetailsReadOnlyValue,
} from "./details-design-model";

export const FIXTURE_REPOSITORY = "fixture-org/fixture-repo";
export const FIXTURE_SESSION_ID = "00000000-0000-4000-8000-00000000a001";
export const FIXTURE_BRANCH_ID = "00000000-0000-4000-8000-00000000b001";
export const FIXTURE_PEOPLE = [
  "Alex Rivera",
  "Sam Lee",
  "Taylor Morgan",
  "Jordan Kim",
] as const;

export const FIXTURE_VIEWER_REASONS: DetailsConfig["viewerReasons"] = {
  "desktop-offline":
    "Fixture: You're offline. Changes can't be saved until the desktop app reconnects.",
  "no-permission": "Fixture: You can view these details but not change them.",
};

export const SAVE_ERROR_LABEL = INLINE_EDIT_SAVE_ERROR_MESSAGE;

export const FIXTURE_REASONS = {
  derivedPeople:
    "Fixture: Everyone who commented here, on its sessions or its pull request. Bots are left out.",
  fromGit: "Fixture: Read from git and the pull request.",
  fromHarness: "Fixture: Recorded by the agent harness.",
  fromProject: "Fixture: Set by the project the issue is filed in.",
  fromPullRequest: "Fixture: Set from the pull request.",
  fromRun: "Fixture: Set automatically by the run.",
  fromSessions: "Fixture: Counted from the sessions on this branch.",
  notYetWritable: "Fixture: Not editable here yet.",
  systemId: "Fixture: Assigned by Closedloop.",
} as const;

export const notEditable = (text: string) =>
  ({
    mode: "read-only",
    reason: { kind: DetailsReadOnlyKind.NotEditable, text },
  }) as const;
export const FROM_GIT = notEditable(FIXTURE_REASONS.fromGit);
export const FROM_SESSIONS = notEditable(FIXTURE_REASONS.fromSessions);
export const FROM_HARNESS = notEditable(FIXTURE_REASONS.fromHarness);
export const FROM_RUN = notEditable(FIXTURE_REASONS.fromRun);
export const SYSTEM_ID = notEditable(FIXTURE_REASONS.systemId);
export const DERIVED_PEOPLE = notEditable(FIXTURE_REASONS.derivedPeople);
export const NOT_YET_WRITABLE = notEditable(FIXTURE_REASONS.notYetWritable);
export const FIXTURE_INCOMPLETE_NOTE = "Fixture: some sources not read yet";
export const fixtureReadOnlyName = (label: string, reason: string) =>
  `Fixture: ${label} is read-only. ${reason}`;

const fakeSave = (next: DetailsFieldValue) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 600, next);
  });

export const editable = () =>
  ({ mode: "editable", onSave: fakeSave }) as const satisfies DetailsFieldEdit;
type ReadOnlyEdit = ReturnType<typeof notEditable>;

export const text = (value: string, mono = false): DetailsEditableValue => ({
  kind: "text",
  mono,
  text: value,
});

export const person = (name: string): DetailsEditableValue => ({
  choices: FIXTURE_PEOPLE,
  kind: "person",
  name,
});

export const custom = (render: () => ReactNode): DetailsReadOnlyValue => ({
  kind: "custom",
  render,
});

export const row = (
  id: DetailsFieldId,
  label: string,
  value: DetailsEditableValue,
  edit: DetailsFieldEdit
): DetailsField<DetailsFieldId> => ({ edit, id, label, value });

export const readRow = (
  id: DetailsFieldId,
  label: string,
  value: DetailsReadOnlyValue,
  edit: ReadOnlyEdit
): DetailsField<DetailsFieldId> => ({ edit, id, label, value });

export const priorityRow = (
  surface: ArtifactPrioritySurface,
  priority: Priority | null
) =>
  row(
    DetailsFieldId.Priority,
    PRIORITY_COLUMN_LABEL,
    { kind: "priority", priority, support: ARTIFACT_PRIORITY_SUPPORT[surface] },
    editable()
  );

export const tagsRow = (tags: readonly string[]) =>
  row(DetailsFieldId.Tags, "Tags", { kind: "tags", tags }, editable());

export const copyRow = (id: DetailsFieldId, label: string, value: string) =>
  readRow(
    id,
    label,
    custom(() =>
      createElement(CopyCell, {
        ariaLabel: `Copy ${label.toLowerCase()}`,
        text: value,
      })
    ),
    SYSTEM_ID
  );

export const dateTimeRow = (
  id: DetailsFieldId,
  label: string,
  iso: string,
  edit: ReadOnlyEdit
) =>
  readRow(
    id,
    label,
    custom(() => createElement(DateTimeCell, { value: iso })),
    edit
  );

export const countRow = (
  id: DetailsFieldId,
  label: string,
  count: number,
  noun: CountNoun,
  edit: ReadOnlyEdit
) =>
  readRow(
    id,
    label,
    custom(() => createElement(DetailsCountCell, { count, noun })),
    edit
  );

type DetailsLinkedRecord = ArtifactLinkedRecord & { href: string | null };

const ARTIFACT_TYPE_BY_PREFIX: Readonly<
  Record<string, Pick<ArtifactLinkedRecord, "icon" | "type">>
> = {
  ISS: { icon: ArtifactTypeIcons.Issue, type: "Issue" },
  PLN: { icon: ArtifactTypeIcons.Document, type: "Plan" },
  PRD: { icon: ArtifactTypeIcons.Document, type: "PRD" },
};
const SLUG_PREFIX = /^[A-Z]+/;

const artifactRecords = (
  host: DetailsDesignHost,
  slugs: readonly string[],
  relationship: string
): readonly DetailsLinkedRecord[] =>
  slugs.map((slug) => ({
    ...(ARTIFACT_TYPE_BY_PREFIX[slug.match(SLUG_PREFIX)?.[0] ?? ""] ?? {
      icon: ArtifactTypeIcons.Document,
      type: "Document",
    }),
    href: host.artifact(slug),
    name: "",
    relationship,
    slug,
  }));

const prRecords = (
  host: DetailsDesignHost,
  numbers: readonly number[],
  relationship: string
): readonly DetailsLinkedRecord[] =>
  numbers.map((num) => ({
    href: host.pullRequest(num, FIXTURE_REPOSITORY),
    icon: GitPullRequestIcon,
    name: "",
    relationship,
    slug: `#${num}`,
    type: "Pull request",
  }));

export const pillsRow = (
  id: DetailsFieldId,
  label: string,
  items: readonly { href: string | null; label: string }[],
  visible?: number
) =>
  readRow(
    id,
    label,
    custom(() => createElement(PillsCell, { items, visible })),
    FROM_GIT
  );

const asPills = (records: readonly DetailsLinkedRecord[]) =>
  records.map(({ href, slug }) => ({ href, label: slug }));

const fixtureTitled = (records: readonly DetailsLinkedRecord[]) =>
  records.map((record) => ({
    ...record,
    name: `Fixture: ${record.type.toLowerCase()} title`,
  }));

const linkedGroup = (
  type: GroupedArtifactType,
  records: readonly DetailsLinkedRecord[]
): LinkedArtifactTableGroup => ({
  heading: LINKED_ARTIFACT_GROUP_HEADINGS[type],
  key: type,
  rows: records.map(
    ({ href, icon, name, relationship, slug }): LinkedArtifactTableRow => ({
      href,
      icon,
      key: `${slug}:${relationship}`,
      name,
      slug,
    })
  ),
});

export const customFields = (): readonly DetailsField[] => [
  {
    edit: editable(),
    id: "cf-customer",
    label: "Fixture: Customer",
    value: text("Fixture: Northwind"),
  },
  {
    edit: editable(),
    id: "cf-risk",
    label: "Fixture: Risk",
    value: text(""),
  },
];

export const SESSION_COLLABORATOR_FIXTURES: Readonly<
  Record<
    BranchIdentityAvailability,
    Extract<DetailsFieldValue, { kind: "people" }>
  >
> = {
  complete: {
    availability: BranchIdentityAvailability.Complete,
    kind: "people",
    people: [
      { key: "Alex Rivera", name: "Alex Rivera" },
      { key: "Jordan Kim", name: "Jordan Kim" },
    ],
  },
  incomplete: {
    availability: BranchIdentityAvailability.Incomplete,
    kind: "people",
    people: [{ key: "Alex Rivera", name: "Alex Rivera" }],
  },
  unavailable: {
    availability: BranchIdentityAvailability.Unavailable,
    kind: "people",
    people: [],
  },
};

export function sessionDetailsConfig(
  host: DetailsDesignHost,
  collaborators = SESSION_COLLABORATOR_FIXTURES.incomplete
): DetailsConfig {
  const F = DetailsFieldId;
  return {
    core: [
      row(
        F.Name,
        "Name",
        text("Fixture: Rebuild Storybook after component tests stalled"),
        FROM_RUN
      ),
      copyRow(F.Slug, "Slug", "SES-0001"),
      row(F.Owner, "Owner", person("Alex Rivera"), NOT_YET_WRITABLE),
      readRow(F.Collaborators, "Collaborators", collaborators, DERIVED_PEOPLE),
      row(
        F.Status,
        "Status",
        {
          kind: "status",
          reason: ArtifactStatusReadOnlyReason.MachineWritten,
          view: artifactStatusView(
            "SES-0001",
            ArtifactStatusVocabulary.Session,
            "active"
          ),
        },
        FROM_RUN
      ),
      priorityRow(ArtifactPrioritySurface.Session, "MEDIUM"),
      row(
        F.DueDate,
        "Due date",
        { date: null, kind: "date" },
        NOT_YET_WRITABLE
      ),
      dateTimeRow(
        F.CreatedAt,
        "Created at",
        "2026-09-25T09:10:00.000Z",
        SYSTEM_ID
      ),
      row(F.CreatedBy, "Created by", person("Jordan Kim"), SYSTEM_ID),
      dateTimeRow(
        F.Updated,
        "Updated at",
        "2026-09-25T09:58:41.000Z",
        SYSTEM_ID
      ),
      row(F.Project, "Project", text("Fixture: project"), FROM_RUN),
      tagsRow(["Design system"]),
      copyRow(F.SessionId, "Session ID", FIXTURE_SESSION_ID),
      row(F.Autonomy, "Autonomy", text("Fixture: 82%"), FROM_HARNESS),
      row(F.Harness, "Harness", text("Claude Code"), FROM_HARNESS),
      row(F.Model, "Model", text("fixture-model", true), FROM_HARNESS),
      row(F.Repository, "Repository", text(FIXTURE_REPOSITORY, true), FROM_GIT),
      row(
        F.OtherRepositories,
        "Other repositories",
        text("fixture-org/fixture-docs", true),
        FROM_GIT
      ),
      dateTimeRow(
        F.Started,
        "Started at",
        "2026-09-25T09:12:04.000Z",
        FROM_HARNESS
      ),
      dateTimeRow(
        F.LastActive,
        "Last active at",
        "2026-09-25T09:58:41.000Z",
        FROM_RUN
      ),
      readRow(
        F.Duration,
        "Duration",
        custom(() =>
          createElement(DurationCell, {
            evidence: "Fixture: first to last event, 09:12:04 → 09:58:41",
            text: "46m 37s",
          })
        ),
        FROM_HARNESS
      ),
      row(F.InputTokens, "Input tokens", text("12,400"), FROM_HARNESS),
      row(F.OutputTokens, "Output tokens", text("3,180"), FROM_HARNESS),
      row(F.CacheReadTokens, "Cache read tokens", text("41,000"), FROM_HARNESS),
      row(
        F.CacheWriteTokens,
        "Cache write tokens",
        text("2,750"),
        FROM_HARNESS
      ),
      readRow(F.Cost, "Estimated cost", custom(host.sessionCost), FROM_HARNESS),
      pillsRow(F.Branch, "Branches", [
        {
          href: host.branch(FIXTURE_BRANCH_ID),
          label: "fixture/rebuild-storybook",
        },
      ]),
      pillsRow(
        F.PullRequests,
        "Pull requests",
        asPills(prRecords(host, [101, 102], ""))
      ),
      countRow(
        F.SubagentCount,
        "Number of subagents",
        2,
        { one: "subagent", other: "subagents" },
        FROM_HARNESS
      ),
      countRow(
        F.ToolUseCount,
        "Number of tool calls",
        148,
        { one: "tool call", other: "tool calls" },
        FROM_HARNESS
      ),
      countRow(
        F.ErrorCount,
        "Number of errors",
        0,
        { one: "error", other: "errors" },
        FROM_HARNESS
      ),
    ],
    customFields: customFields(),
    linkRows: [
      pillsRow(
        F.LinkedArtifacts,
        "Linked artifacts",
        asPills(
          artifactRecords(
            host,
            ["ISS-0001", "ISS-0002", "PRD-0001", "PLN-0001", "ISS-0003"],
            ""
          )
        ),
        3
      ),
    ],
    linked: [],
    viewerReasons: FIXTURE_VIEWER_REASONS,
    readOnlyName: fixtureReadOnlyName,
    saveErrorLabel: SAVE_ERROR_LABEL,
  };
}

export function branchDetailsConfig(host: DetailsDesignHost): DetailsConfig {
  const F = DetailsFieldId;
  const loc =
    LOC_METRIC_DEFINITION[LocMetricDefinitionId.BranchDetailPublicationLoc];
  return {
    core: [
      row(
        F.Name,
        "Name",
        text("fixture/graduate-row-range-drag", true),
        FROM_GIT
      ),
      row(F.Slug, "Slug", text(""), SYSTEM_ID),
      row(F.Owner, "Owner", person("Sam Lee"), NOT_YET_WRITABLE),
      readRow(
        F.Collaborators,
        "Collaborators",
        {
          availability: BranchIdentityAvailability.Incomplete,
          kind: "people",
          people: [
            { key: "Sam Lee", name: "Sam Lee" },
            { key: "Alex Rivera", name: "Alex Rivera" },
            { key: "Jordan Kim", name: "Jordan Kim" },
          ],
        },
        DERIVED_PEOPLE
      ),
      row(
        F.Status,
        "Status",
        {
          kind: "status",
          reason: ArtifactStatusReadOnlyReason.ProviderDerived,
          view: artifactStatusView(
            "BR-0001",
            ArtifactStatusVocabulary.Branch,
            "review"
          ),
        },
        notEditable(FIXTURE_REASONS.fromPullRequest)
      ),
      priorityRow(ArtifactPrioritySurface.Branch, "HIGH"),
      row(
        F.DueDate,
        "Due date",
        { date: "2026-10-15", kind: "date" },
        NOT_YET_WRITABLE
      ),
      dateTimeRow(
        F.CreatedAt,
        "Created at",
        "2026-09-20T14:02:00.000Z",
        SYSTEM_ID
      ),
      row(F.CreatedBy, "Created by", person("Alex Rivera"), SYSTEM_ID),
      dateTimeRow(
        F.Updated,
        "Updated at",
        "2026-09-27T08:30:00.000Z",
        SYSTEM_ID
      ),
      row(F.Project, "Project", text("Fixture: project"), FROM_RUN),
      readRow(
        F.Parent,
        "Parent",
        custom(() =>
          createElement(LinkPillCell, {
            item: { href: host.artifact("ISS-0004"), label: "ISS-0004" },
          })
        ),
        SYSTEM_ID
      ),
      tagsRow([]),
      row(F.Repository, "Repository", text(FIXTURE_REPOSITORY, true), FROM_GIT),
      row(
        F.PullRequests,
        "Pull Request",
        text("#201 Fixture: pull request title · open"),
        FROM_GIT
      ),
      row(F.ChecksStatus, "Checks status", text("8/9 passing"), FROM_GIT),
      readRow(
        F.Changes,
        "Changes",
        { additions: 1284, deletions: 377, kind: "changes" },
        FROM_GIT
      ),
      countRow(
        F.CommitCount,
        "Commit count",
        12,
        { one: "commit", other: "commits" },
        FROM_GIT
      ),
      row(F.Cost, "Estimated cost", text("$12.40"), FROM_SESSIONS),
      row(F.LocPerDollar, loc.canonicalLabel, text("120", true), FROM_SESSIONS),
      countRow(
        F.LinkedSessions,
        "Sessions",
        7,
        { one: "session", other: "sessions" },
        FROM_SESSIONS
      ),
    ],
    customFields: [],
    linkRows: [],
    linked: [
      linkedGroup(
        ArtifactType.Document,
        fixtureTitled(
          artifactRecords(
            host,
            ["ISS-0004", "PRD-0002"],
            LINKED_ARTIFACT_RELATIONSHIP_LABELS[LinkType.Produces][
              LinkEnd.Target
            ]
          )
        )
      ),
      linkedGroup(
        ArtifactType.Session,
        fixtureTitled([
          {
            href: null,
            icon: ArtifactTypeIcons.Session,
            name: "",
            relationship:
              LINKED_ARTIFACT_RELATIONSHIP_LABELS[LinkType.RelatesTo][
                LinkEnd.Target
              ],
            slug: "SES-0001",
            type: "Session",
          },
        ])
      ),
    ],
    viewerReasons: FIXTURE_VIEWER_REASONS,
    readOnlyName: fixtureReadOnlyName,
    saveErrorLabel: SAVE_ERROR_LABEL,
  };
}

export function issueDetailsConfig(host: DetailsDesignHost): DetailsConfig {
  const F = DetailsFieldId;
  return {
    core: [
      row(F.Name, "Name", text("Fixture: Details tab"), editable()),
      row(
        F.Status,
        "Status",
        {
          allowedTargets: ISSUE_STATUS_OPTIONS,
          kind: "status",
          view: artifactStatusView(
            "ISS-0005",
            ArtifactStatusVocabulary.Issue,
            "IN_PROGRESS"
          ),
        },
        editable()
      ),
      priorityRow(ArtifactPrioritySurface.Artifact, "HIGH"),
      row(F.Assignee, "Assignee", person("Taylor Morgan"), editable()),
      row(F.Project, "Project", text("Fixture: project"), editable()),
      copyRow(F.IssueId, "Issue ID", "ISS-0005"),
      row(F.DueDate, "Due date", { date: null, kind: "date" }, editable()),
      tagsRow(["Design system", "Research"]),
    ],
    customFields: customFields(),
    linkRows: [],
    linked: [
      linkedGroup(ArtifactType.Document, [
        ...artifactRecords(host, ["PLN-0002"], "Plan"),
        ...artifactRecords(host, ["PRD-0003"], "Context"),
      ]),
      linkedGroup(ArtifactType.Branch, [
        {
          href: host.branch(FIXTURE_BRANCH_ID),
          icon: ArtifactTypeIcons.Branch,
          name: "fixture/details-design",
          relationship: "Branches",
          slug: "BR-0001",
          type: "Branch",
        },
      ]),
    ],
    viewerReasons: FIXTURE_VIEWER_REASONS,
    readOnlyName: fixtureReadOnlyName,
    saveErrorLabel: SAVE_ERROR_LABEL,
  };
}

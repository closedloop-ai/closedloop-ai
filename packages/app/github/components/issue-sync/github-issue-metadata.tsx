"use client";

import { SettingsPanelDataStateView } from "@repo/app/settings/v2/components/settings-panel-data-state-view";
import { SettingsPanelDataState } from "@repo/app/settings/v2/lib/settings-panel-data-state";
import { formatDateTime } from "@repo/app/shared/lib/date-utils";
import type { ReactNode } from "react";
import { z } from "zod";

export function GitHubIssueMetadata({
  metadata,
  fieldControls,
}: {
  metadata?: unknown;
  fieldControls?: { milestone?: ReactNode; type?: ReactNode };
}) {
  if (metadata === undefined) {
    return null;
  }
  const raw = providerMetadataRecordSchema.safeParse(metadata);
  const parsed = issueMetadataSchema.safeParse(
    raw.success ? raw.data : metadata
  );
  if (!(raw.success && parsed.success)) {
    return (
      <SettingsPanelDataStateView
        state={SettingsPanelDataState.Unavailable}
        subject="GitHub issue details"
      />
    );
  }
  const issue = parsed.data;
  let sourceStatus = issue.status;
  if (sourceStatus && typeof sourceStatus === "object") {
    sourceStatus = sourceStatus.name;
  }
  const rows: [string, ReactNode | undefined][] = [
    ["GitHub status", issue.state],
    ["Resolution", issue.state_reason],
    [
      "Author",
      issue.user === null ? null : issue.user?.name || issue.user?.login,
    ],
    [
      "Assignee",
      issue.assignees?.map((person) => person.name || person.login).join(", "),
    ],
    [
      "Milestone",
      fieldControls?.milestone ??
        (issue.milestone === null ? null : issue.milestone?.title),
    ],
    [
      "Type",
      fieldControls?.type ?? (issue.type === null ? null : issue.type?.name),
    ],
    ["Status", sourceStatus],
    ["Locked", issue.locked?.toString()],
    ["Lock reason", issue.active_lock_reason],
    ["Comments", issue.comments?.toString()],
    [
      "Closed by",
      issue.closed_by === null
        ? null
        : issue.closed_by?.name || issue.closed_by?.login,
    ],
    [
      "Sub-issues",
      issue.sub_issues_summary
        ? `${issue.sub_issues_summary.completed} / ${issue.sub_issues_summary.total}`
        : undefined,
    ],
    ["Blocked by", issue.issue_dependencies_summary?.blocked_by.toString()],
    [
      "Total blocked by",
      issue.issue_dependencies_summary?.total_blocked_by.toString(),
    ],
    ["Blocking", issue.issue_dependencies_summary?.blocking.toString()],
    [
      "Total blocking",
      issue.issue_dependencies_summary?.total_blocking.toString(),
    ],
    ["Issue fields", issue.issue_field_values?.length === 0 ? null : undefined],
  ];
  const dates = [
    ["Created", issue.created_at],
    ["Updated", issue.updated_at],
    ["Closed", issue.closed_at],
  ];
  return (
    <dl className="space-y-2 text-sm">
      {rows
        .filter(([, value]) => value !== undefined)
        .map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words">{value || "—"}</dd>
          </div>
        ))}
      {issue.reactions ? (
        <div>
          <dt className="text-muted-foreground">Reactions</dt>
          <dd>
            <ReactionFacts value={raw.data.reactions} />
          </dd>
        </div>
      ) : null}
      {dates
        .filter(([, value]) => value !== undefined)
        .map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd>
              {value ? (
                <time dateTime={value}>{formatDateTime(value)}</time>
              ) : (
                "—"
              )}
            </dd>
          </div>
        ))}
      {Object.entries(raw.data)
        .filter(([key]) => !standardIssueKeys.has(key))
        .map(([key, value]) => (
          <div key={key}>
            <dt className="text-muted-foreground">
              {key.replaceAll("_", " ")}
            </dt>
            <dd>
              <SourceMetadataValue value={value} />
            </dd>
          </div>
        ))}
      {issue.issue_field_values && issue.issue_field_values.length > 0 ? (
        <div>
          <dt className="text-muted-foreground">Issue fields</dt>
          <dd>
            <SourceMetadataValue value={raw.data.issue_field_values} />
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

const countSchema = z.number().int().nonnegative().safe();
const actorSchema = z.object({
  login: z.string().min(1),
  name: z.string().nullable().optional(),
});
const issueMetadataSchema = z.object({
  state: z.string().min(1).optional(),
  state_reason: z.string().nullable().optional(),
  user: actorSchema.nullable().optional(),
  closed_by: actorSchema.nullable().optional(),
  assignees: z.array(actorSchema).optional(),
  milestone: z.object({ title: z.string() }).nullable().optional(),
  type: z.object({ name: z.string() }).nullable().optional(),
  status: z
    .union([z.string(), z.object({ name: z.string() })])
    .nullable()
    .optional(),
  locked: z.boolean().optional(),
  active_lock_reason: z.string().nullable().optional(),
  comments: countSchema.optional(),
  reactions: z
    .object({
      total_count: countSchema,
      "+1": countSchema.optional(),
      "-1": countSchema.optional(),
      laugh: countSchema.optional(),
      hooray: countSchema.optional(),
      confused: countSchema.optional(),
      heart: countSchema.optional(),
      rocket: countSchema.optional(),
      eyes: countSchema.optional(),
    })
    .optional(),
  sub_issues_summary: z
    .object({
      total: countSchema,
      completed: countSchema,
      percent_completed: z.number().min(0).max(100),
    })
    .refine((value) => value.completed <= value.total)
    .optional(),
  issue_dependencies_summary: z
    .object({
      blocked_by: countSchema,
      total_blocked_by: countSchema,
      blocking: countSchema,
      total_blocking: countSchema,
    })
    .optional(),
  issue_field_values: z.array(z.unknown()).optional(),
  created_at: z.iso.datetime().optional(),
  updated_at: z.iso.datetime().optional(),
  closed_at: z.iso.datetime().nullable().optional(),
});

function SourceMetadataValue({
  value,
}: {
  value?: z.infer<typeof providerMetadataValueSchema>;
}) {
  if (value === undefined) {
    return null;
  }
  if (value === null) {
    return <>—</>;
  }
  if (Array.isArray(value)) {
    return value.length ? (
      <ul className="space-y-1">
        {Object.entries(value).map(([position, item]) => (
          <li key={position}>
            <SourceMetadataValue value={item} />
          </li>
        ))}
      </ul>
    ) : (
      <>—</>
    );
  }
  if (typeof value === "object") {
    return (
      <dl className="space-y-1">
        {Object.entries(value).map(([key, item]) => (
          <div key={key}>
            <dt className="text-muted-foreground">
              {key.replaceAll("_", " ")}
            </dt>
            <dd className="break-words">
              <SourceMetadataValue value={item} />
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <span className="whitespace-pre-wrap break-words">{String(value)}</span>
  );
}
const providerMetadataValueSchema = z.json();
const providerMetadataRecordSchema = z.record(
  z.string(),
  providerMetadataValueSchema
);
const standardIssueKeys = new Set([
  "id",
  "node_id",
  "number",
  "title",
  "body",
  "url",
  "repository_url",
  "labels_url",
  "comments_url",
  "events_url",
  "html_url",
  "timeline_url",
  "assignee",
  "assignees",
  "labels",
  "user",
  "state",
  "state_reason",
  "milestone",
  "type",
  "status",
  "locked",
  "active_lock_reason",
  "comments",
  "reactions",
  "sub_issues_summary",
  "issue_dependencies_summary",
  "issue_field_values",
  "created_at",
  "updated_at",
  "closed_at",
  "closed_by",
]);

function ReactionFacts({
  value,
}: {
  value?: z.infer<typeof providerMetadataValueSchema>;
}) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return (
      <SourceMetadataValue
        value={Object.fromEntries(
          Object.entries(value).filter(([key]) => key !== "url")
        )}
      />
    );
  }
  return null;
}

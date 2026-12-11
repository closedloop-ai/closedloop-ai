"use client";

import type {
  AgentSessionDetail,
  SessionLinkedArtifact,
} from "@repo/api/src/types/agent-session";
import type { SessionCollaborators } from "@repo/api/src/types/artifact-collaborators";
import {
  LOC_METRIC_DEFINITION,
  LocMetricDefinitionId,
} from "@repo/api/src/types/loc-metric-definitions";
import type { DisplayedSessionStatus } from "@repo/api/src/types/session-status";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import {
  Collaborators,
  collaboratorPeopleFromSource,
} from "@repo/app/shared/components/collaborators";
import type { LinkedArtifactTableGroup } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-linked-artifacts-table";
import {
  CellText,
  personValue,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-cells";
import {
  type DetailsConfig,
  type DetailsField,
  DetailsFieldId,
  type DetailsFieldValue,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { DetailsTabSections } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-sections";
import { formatUtcDateForInput } from "@repo/app/shared/lib/date-utils";
import {
  automaticField,
  copyField,
  countField,
  dateTimeField,
  notYetWritableField,
  readOnlyField,
} from "@repo/app/shared/lib/details-field-constructors";
import { DETAILS_UNAVAILABLE_LABEL } from "@repo/app/shared/lib/details-lock-copy";
import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import { useSessionShellCollaborators } from "../../hooks/use-session-shell-collaborators";
import {
  claudeReportedCost,
  costLabelIsFigure,
  deriveCostAvailability,
  hasRecordedTokenUsage,
} from "../../lib/cost-availability";
import { resolveSessionOwner } from "../../lib/session-owner";
import { resolveSessionRepositoryFullName } from "../../lib/session-repository-label";
import { resolveSubagentCount } from "../../lib/subagent-transcripts";
import { SessionStatusBadge } from "../session-status-badges";
import { formatSessionLocPerDollar } from "./detail-content";
import { SessionLinkedArtifactGroupsScope } from "./session-linked-artifact-groups-scope";
import { sessionDetailsTabConfig } from "./session-shell-details-additional";
import {
  SessionDetailsCostCell,
  SessionDetailsDurationCell,
  SessionDetailsTokenCell,
} from "./session-shell-details-cells";
import { SessionShellCustomFieldRows } from "./session-shell-details-custom-fields";
import { derivedTextField, textField } from "./session-shell-details-fields";
import {
  priorityRow,
  sessionProjectRow,
  tagsRow,
} from "./session-shell-details-write-rows";
import {
  resolveSessionAutonomyExplanation,
  SessionAutonomyValue,
} from "./values/session-autonomy-value";
import { SessionOtherRepositoriesValue } from "./values/session-other-repositories-value";
import { useSessionSyncValueLabel } from "./values/session-sync-value";

export const unavailableLabel = DETAILS_UNAVAILABLE_LABEL;

export type SessionShellDetailsProps = {
  session: AgentSessionDetail;
  displayedStatus: DisplayedSessionStatus;
  buildArtifactHref?: (artifact: SessionLinkedArtifact) => string | null;
  artifactHrefPending?: boolean;
  getBranchHref?: (branchArtifactId: string) => string;
  transcriptNeverExpected?: boolean;
};

export function SessionShellDetails(props: SessionShellDetailsProps) {
  const { collaborators } = useSessionShellCollaborators(props.session.id);
  const syncValueLabel = useSessionSyncValueLabel(
    props.session,
    props.transcriptNeverExpected
  );
  const locPerDollarLabel =
    LOC_METRIC_DEFINITION[LocMetricDefinitionId.SessionDetailMergedLoc]
      .canonicalLabel;
  return (
    <div className="sd3-details">
      <SessionShellCustomFieldRows session={props.session}>
        {(customFieldRows) => (
          <SessionLinkedArtifactGroupsScope hosts={props}>
            {(linked, linkedFailed) => (
              <DetailsTabSections
                config={sessionDetailsTabConfig(
                  sessionShellDetailsConfig(
                    props,
                    collaborators,
                    syncValueLabel,
                    locPerDollarLabel,
                    customFieldRows,
                    linked,
                    linkedFailed
                  ),
                  props.session
                )}
                priorityEditor={ArtifactPriorityEditor}
              />
            )}
          </SessionLinkedArtifactGroupsScope>
        )}
      </SessionShellCustomFieldRows>
    </div>
  );
}

export function SessionShellCollaborators({
  sessionId,
}: {
  sessionId: string;
}) {
  const { collaborators, isPending } = useSessionShellCollaborators(sessionId);
  if (isPending) {
    return null;
  }
  return <Collaborators people={collaboratorPeopleFromSource(collaborators)} />;
}

export function sessionShellDetailsConfig(
  props: SessionShellDetailsProps,
  collaborators: SessionCollaborators,
  syncValueLabel: string | null = null,
  locPerDollarLabel: string = LOC_METRIC_DEFINITION[
    LocMetricDefinitionId.SessionDetailMergedLoc
  ].label,
  customFieldRows: readonly DetailsField[] = [],
  linked: readonly LinkedArtifactTableGroup[] = [],
  linkedFailed = false
): DetailsConfig {
  const { session, displayedStatus } = props;
  const field = DetailsFieldId;
  const collaboratorStack = collaboratorPeopleFromSource(collaborators);
  const people: DetailsFieldValue = {
    kind: "people",
    people: collaboratorStack,
    availability: collaborators.availability,
  };
  const usageRecorded = hasRecordedTokenUsage({
    inputTokens: session.tokensIn,
    outputTokens: session.tokensOut,
    cacheReadTokens: session.cache,
    cacheWriteTokens: session.cacheWrite,
  });
  const tokenField = (
    id: DetailsFieldId,
    label: string,
    value: number | null | undefined
  ) =>
    // ISS-13169: a session that recorded no usage draws every counter as the
    // dash and the sentence saying why (ISS-5637), never as an omitted row.
    automaticField(id, label, {
      kind: "custom",
      empty: usageRecorded && value == null,
      render: () => <SessionDetailsTokenCell session={session} value={value} />,
    });
  const untrackedRepositoryTargets = session.untrackedRepositoryTargets ?? [];
  const autonomyExplanation = resolveSessionAutonomyExplanation(session);
  return {
    core: [
      textField(field.Name, "Name", session.name),
      copyField(field.Slug, "Slug", session.slug),
      readOnlyField(
        field.Owner,
        "Owner",
        personValue(resolveSessionOwner(session))
      ),
      automaticField(field.Collaborators, "Collaborators", people),
      readOnlyField(field.Status, "Status", {
        kind: "custom",
        render: () => (
          <SessionStatusBadge
            artifactId={session.id}
            status={displayedStatus}
          />
        ),
      }),
      automaticField(field.Sync, "Sync", {
        kind: "text",
        text: syncValueLabel ?? "",
      }),
      ...priorityRow(session),
      notYetWritableField(field.DueDate, "Due date", {
        kind: "date",
        date: session.dueDate ? formatUtcDateForInput(session.dueDate) : null,
      }),
      dateTimeField(field.CreatedAt, "Created at", session.createdAt),
      automaticField(
        field.CreatedBy,
        "Created by",
        personValue(session.createdBy)
      ),
      dateTimeField(field.Updated, "Updated at", session.recordUpdatedAt),
      ...sessionProjectRow(session),
      ...tagsRow(session),
      copyField(field.SessionId, "Session ID", session.externalSessionId),
      // ISS-13169: an unrecorded score draws its dash and sentence (ISS-5581).
      automaticField(field.Autonomy, "Autonomy", {
        kind: "custom",
        render: () => (
          <CellText className="flex-wrap gap-x-2">
            <SessionAutonomyValue session={session} />
            {autonomyExplanation ? (
              <span className="text-muted-foreground text-xs">
                {autonomyExplanation}
              </span>
            ) : null}
          </CellText>
        ),
      }),
      derivedTextField(field.Harness, "Harness", session.harness),
      derivedTextField(
        field.Model,
        "Model",
        session.primaryModel ?? session.model,
        true
      ),
      derivedTextField(
        field.Repository,
        "Repository",
        resolveSessionRepositoryFullName(session),
        true
      ),
      automaticField(field.OtherRepositories, "Other repositories", {
        kind: "custom",
        empty: untrackedRepositoryTargets.length === 0,
        render: () => (
          <CellText className="flex-wrap gap-1.5">
            <SessionOtherRepositoriesValue
              targets={untrackedRepositoryTargets}
            />
          </CellText>
        ),
      }),
      dateTimeField(field.Started, "Started at", session.startedAt),
      dateTimeField(field.LastActive, "Last active at", session.lastActivityAt),
      automaticField(field.Duration, "Duration", {
        kind: "custom",
        empty: session.startedAt == null,
        render: () => <SessionDetailsDurationCell session={session} />,
      }),
      tokenField(field.InputTokens, "Input tokens", session.tokensIn),
      tokenField(field.OutputTokens, "Output tokens", session.tokensOut),
      tokenField(field.CacheReadTokens, "Cache read tokens", session.cache),
      tokenField(
        field.CacheWriteTokens,
        "Cache write tokens",
        session.cacheWrite
      ),
      automaticField(field.Cost, "Estimated cost", {
        kind: "custom",
        // Drawn whenever `SessionCostValue` has a figure to print: our estimate
        // or Claude's reported cost (ISS-7229). The cell reads the reported-cost
        // gate; closed, it prints the estimate's dash, never hides a figure.
        // An unrecorded session draws the dash beside its token rows'
        // (ISS-5637, ISS-13169).
        empty:
          usageRecorded &&
          !(
            costLabelIsFigure(deriveCostAvailability(session)) ||
            claudeReportedCost(session) !== null
          ),
        render: () => <SessionDetailsCostCell session={session} />,
      }),
      automaticField(field.LocPerDollar, locPerDollarLabel, {
        kind: "custom",
        render: () => (
          <CellText className="font-mono">
            {formatSessionLocPerDollar(session)}
          </CellText>
        ),
      }),
      countField(
        field.SubagentCount,
        "Number of subagents",
        resolveSubagentCount(session),
        SUBAGENT_NOUN
      ),
      countField(
        field.ToolUseCount,
        "Number of tool calls",
        session.toolCallsTotal ?? session.toolUseCount,
        TOOL_CALL_NOUN
      ),
      countField(
        field.ErrorCount,
        "Number of errors",
        session.errorCount,
        ERROR_NOUN
      ),
    ],
    customFields: customFieldRows,
    linkRows: [],
    linked,
    ...(linkedFailed ? { linkedUnavailable: unavailableLabel } : {}),
    viewerReasons: {
      "desktop-offline": unavailableLabel,
      "no-permission": unavailableLabel,
    },
    saveErrorLabel: INLINE_EDIT_SAVE_ERROR_MESSAGE,
    readOnlyName: (label, reason) => `${label}: ${reason}`,
  };
}

const SUBAGENT_NOUN: CountNoun = { one: "subagent", other: "subagents" };
const TOOL_CALL_NOUN: CountNoun = { one: "tool call", other: "tool calls" };
const ERROR_NOUN: CountNoun = { one: "error", other: "errors" };

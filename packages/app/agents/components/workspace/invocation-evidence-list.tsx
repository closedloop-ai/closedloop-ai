"use client";

import {
  AgentComponentKind,
  SourceAccessState,
  type SourceOccurrence,
  SourceOccurrenceType,
} from "@repo/api/src/types/agent-component";
import {
  type AgentComponentInvocationAnchor,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  type AgentComponentInvocationReadPage,
  type AgentComponentInvocationReadRow,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import { formatNumber } from "@repo/app/shared/lib/format-utils";
import { Chip } from "@repo/design-system/components/ui/chip";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-v2";
import { CopyButton } from "@repo/design-system/components/ui/primitives/copy-button";
import type { GridTableV2Column } from "@repo/design-system/lib/grid-table-v2-types";
import { Link } from "@repo/navigation/link";
import { FileSearchIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { AGENTS_PAGE_SIZE } from "../../lib/agents-timeframe";
import {
  DetailTabUnit,
  detailTabTruncationReadout,
} from "../../lib/detail-tab-truncation-readout";
import { portableDefinitionPath } from "../../lib/portable-definition-path";
import {
  MAIN_TRANSCRIPT_FILE_KEY,
  withTranscriptInvocationParams,
} from "../../lib/session-transcript-href";

export type InvocationEvidenceListProps = {
  page: AgentComponentInvocationReadPage;
  getSessionHref?: (sessionId: string) => string | null;
};

export function InvocationEvidenceList({
  page,
  getSessionHref,
}: InvocationEvidenceListProps) {
  const rows = useMemo(
    () =>
      page.items.slice().sort(compareInvocationRows).slice(0, AGENTS_PAGE_SIZE),
    [page.items]
  );
  const population = invocationEvidencePopulation(page);
  const truncationNotice = detailTabTruncationReadout({
    isTotalPartial: population.isFloor,
    rendered: rows.length,
    total: population.total,
    unit: DetailTabUnit.Invocations,
  });

  if (rows.length === 0) {
    return (
      <section aria-label="Invocation evidence">
        <EmptyState
          description="No exact invocation evidence has been recorded for this component yet."
          icon={FileSearchIcon}
          size="compact"
          title="No evidence recorded"
        />
      </section>
    );
  }

  return (
    <section aria-label="Invocation evidence">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3">
        <p className="flex flex-wrap gap-x-3 text-muted-foreground text-sm">
          <span>{formatInvocationPopulation(population)} recorded</span>
          <span>
            Attribution exceptions: {page.unmatchedCount} unmatched ·{" "}
            {page.ambiguousCount} ambiguous
          </span>
        </p>
      </div>

      <ProductGridTableV2<AgentComponentInvocationReadRow>
        columns={INVOCATION_COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={INVOCATION_GRID_TEMPLATE_COLUMNS}
        items={rows}
        leadingLabel="Invocation"
        renderCell={(columnId, row) =>
          renderInvocationCell(columnId, row, getSessionHref)
        }
        renderLead={renderInvocationLead}
        virtualizeRows={false}
      />
      {truncationNotice ? (
        <p className="mt-2 px-4 text-muted-foreground text-sm">
          {truncationNotice}
        </p>
      ) : null}
    </section>
  );
}

function invocationEvidencePopulation(page: AgentComponentInvocationReadPage): {
  total: number;
  isFloor: boolean;
} {
  const delivered = page.items.length;
  return page.total >= delivered
    ? { total: page.total, isFloor: false }
    : { total: delivered, isFloor: true };
}

function formatInvocationPopulation({
  total,
  isFloor,
}: {
  total: number;
  isFloor: boolean;
}): string {
  return isFloor ? `${formatNumber(total)}+` : formatNumber(total);
}

function renderInvocationLead(row: AgentComponentInvocationReadRow): ReactNode {
  return (
    <div className="min-w-0">
      <div className="truncate font-medium text-sm">
        {row.normalizedName ?? row.rawName ?? row.componentKey}
      </div>
      <div className="truncate font-mono text-muted-foreground text-xs">
        {KIND_LABELS[row.kind]} · {formatInvocationTime(row.invokedAt)}
      </div>
    </div>
  );
}

function renderInvocationCell(
  columnId: string,
  row: AgentComponentInvocationReadRow,
  getSessionHref: InvocationEvidenceListProps["getSessionHref"]
): ReactNode {
  if (columnId === "context") {
    return <InvocationContext getSessionHref={getSessionHref} row={row} />;
  }
  if (columnId === "revision") {
    return <ExactVersion row={row} />;
  }
  if (columnId === "status") {
    return <StatusChip status={row.status} />;
  }
  if (columnId === "source") {
    return <EvidenceSource row={row} />;
  }
  return null;
}

function InvocationContext({
  row,
  getSessionHref,
}: {
  row: AgentComponentInvocationReadRow;
  getSessionHref: InvocationEvidenceListProps["getSessionHref"];
}) {
  const sessionHref = invocationSessionHref(row, getSessionHref);
  const sessionLabel = row.externalSessionId || row.sessionId;
  return (
    <div className="min-w-0">
      {sessionHref ? (
        <Link
          className="block truncate text-primary text-sm underline-offset-4 hover:underline"
          href={sessionHref}
        >
          {sessionLabel}
        </Link>
      ) : (
        <span className="block truncate text-muted-foreground text-sm">
          {sessionLabel}
        </span>
      )}
      <span className="block truncate font-mono text-muted-foreground text-xs">
        {row.branchName ?? "Not captured"}
      </span>
    </div>
  );
}

function ExactVersion({ row }: { row: AgentComponentInvocationReadRow }) {
  const value = row.definitionHash ?? row.definitionVersionId;
  if (!value) {
    return <GridEmptyValue />;
  }
  const isHash = row.definitionHash === value;
  return (
    <div className="flex min-w-0 items-center gap-1">
      <span className="truncate font-mono text-xs" title={value}>
        {isHash ? "sha256:" : "rev:"}
        {shortIdentifier(value)}
      </span>
      <CopyButton label={isHash ? "Copy hash" : "Copy revision"} text={value} />
    </div>
  );
}

function EvidenceSource({ row }: { row: AgentComponentInvocationReadRow }) {
  const source = formatGenuineSource(row);
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 items-center gap-1">
        <span className="truncate text-xs" title={source}>
          {source}
        </span>
        {source === "Not captured" ? null : (
          <CopyButton label="Copy source" text={source} />
        )}
      </div>
      <span className="block truncate text-muted-foreground text-xs">
        {EVIDENCE_LABELS[row.evidenceClass]}
      </span>
    </div>
  );
}

function StatusChip({
  status,
}: {
  status: AgentComponentInvocationReadRow["status"];
}) {
  return (
    <Chip size="sm" variant={statusChipVariant(status)}>
      {STATUS_LABELS[status]}
    </Chip>
  );
}

function invocationSessionHref(
  row: AgentComponentInvocationReadRow,
  getSessionHref: InvocationEvidenceListProps["getSessionHref"]
): string | null {
  const rawHref = getSessionHref?.(row.sessionId) ?? null;
  if (!rawHref) {
    return null;
  }
  const baseHref = rawHref.startsWith("#") ? rawHref.slice(1) : rawHref;
  return withTranscriptInvocationParams(
    baseHref,
    invocationTranscriptFileKey(row),
    invocationLinkAnchor(row)
  );
}

function invocationTranscriptFileKey(
  row: AgentComponentInvocationReadRow
): string {
  if (
    row.anchor.kind === AgentComponentInvocationAnchorKind.Agent &&
    row.anchor.transcriptFileId
  ) {
    return `subagent:${row.anchor.transcriptFileId}`;
  }
  if (row.childSessionId) {
    return `subagent:${row.childSessionId}`;
  }
  if (
    row.externalAgentId &&
    (row.anchor.kind === AgentComponentInvocationAnchorKind.Agent ||
      row.relationship !== AgentComponentInvocationRelationship.Direct)
  ) {
    return `subagent:${row.externalAgentId}`;
  }
  return MAIN_TRANSCRIPT_FILE_KEY;
}

function invocationLinkAnchor(
  row: AgentComponentInvocationReadRow
): AgentComponentInvocationAnchor {
  if (
    row.anchor.kind === AgentComponentInvocationAnchorKind.Event &&
    !row.anchor.providerToolUseId
  ) {
    return {
      ...row.anchor,
      ...(row.providerInvocationId
        ? { providerToolUseId: row.providerInvocationId }
        : {}),
    };
  }
  if (
    row.anchor.kind === AgentComponentInvocationAnchorKind.Agent &&
    !row.anchor.externalAgentId
  ) {
    return {
      ...row.anchor,
      ...(row.externalAgentId ? { externalAgentId: row.externalAgentId } : {}),
    };
  }
  return row.anchor;
}

function invocationSortKey(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return typeof value === "string" ? value : "";
}

function compareInvocationRows(
  left: AgentComponentInvocationReadRow,
  right: AgentComponentInvocationReadRow
): number {
  const byTime = invocationSortKey(right.invokedAt).localeCompare(
    invocationSortKey(left.invokedAt)
  );
  if (byTime !== 0) {
    return byTime;
  }
  const bySequence = right.sequence - left.sequence;
  return bySequence === 0 ? left.id.localeCompare(right.id) : bySequence;
}

function formatInvocationTime(value: string | null): string {
  if (!value) {
    return "Not captured";
  }
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toLocaleString() : value;
}

function formatGenuineSource(row: AgentComponentInvocationReadRow): string {
  if (row.sourceOccurrence) {
    return formatSourceOccurrence(row.sourceOccurrence);
  }
  if (
    row.evidenceClass ===
      AgentComponentInvocationEvidenceClass.RepositoryCommit &&
    row.repositoryFullName
  ) {
    return [
      row.repositoryFullName,
      row.repositoryCommit ? `@${row.repositoryCommit}` : null,
      row.sourcePath,
    ]
      .filter(Boolean)
      .join(" ");
  }
  if (
    row.evidenceClass ===
      AgentComponentInvocationEvidenceClass.PackMembership &&
    row.packId
  ) {
    return `Pack ${row.packId}`;
  }
  if (
    row.evidenceClass ===
    AgentComponentInvocationEvidenceClass.CollectorSnapshot
  ) {
    return row.sourcePath ?? "Not captured";
  }
  return "Not captured";
}

function formatSourceOccurrence(source: SourceOccurrence): string {
  const access =
    source.accessState === SourceAccessState.Inaccessible
      ? " (inaccessible)"
      : "";
  return `${formatSourceOccurrenceBody(source)}${access}`;
}

function formatSourceOccurrenceBody(source: SourceOccurrence): string {
  const localPath = source.localPath
    ? portableDefinitionPath(source.localPath)
    : null;
  switch (source.occurrenceType) {
    case SourceOccurrenceType.Repository:
      return [
        source.repoFullName,
        source.repoCommit ? `@${source.repoCommit}` : null,
        source.repoPath,
      ]
        .filter(Boolean)
        .join(" ");
    case SourceOccurrenceType.Local:
      return [source.computeTargetId, localPath].filter(Boolean).join(" · ");
    case SourceOccurrenceType.Pack:
      return source.packId ? `Pack ${source.packId}` : "Pack source";
    case SourceOccurrenceType.StaticFile:
      return localPath ? `Static file · ${localPath}` : "Static file";
    case SourceOccurrenceType.Distributed:
      return source.packId ? `Distributed · ${source.packId}` : "Distributed";
    case SourceOccurrenceType.BuiltinClaude:
      return "Built-in (Claude)";
    case SourceOccurrenceType.BuiltinCodex:
      return "Built-in (Codex)";
    default:
      return assertNeverOccurrenceType(source.occurrenceType);
  }
}

function assertNeverOccurrenceType(value: never): string {
  return typeof value === "string" ? value : "Unknown source";
}

const STATUS_LABELS = {
  [AgentComponentInvocationAttributionStatus.Matched]: "Matched",
  [AgentComponentInvocationAttributionStatus.Unresolved]: "Unresolved",
  [AgentComponentInvocationAttributionStatus.Unmatched]: "Unmatched",
  [AgentComponentInvocationAttributionStatus.Ambiguous]: "Ambiguous",
} as const;

const KIND_LABELS = {
  [AgentComponentKind.Subagent]: "Subagent",
  [AgentComponentKind.Command]: "Command",
  [AgentComponentKind.Skill]: "Skill",
  [AgentComponentKind.Workflow]: "Workflow",
  [AgentComponentKind.Mcp]: "MCP",
  [AgentComponentKind.Hook]: "Hook",
  [AgentComponentKind.Config]: "Config",
  [AgentComponentKind.Plugin]: "Plugin",
  [AgentComponentKind.Tool]: "Tool",
  [AgentComponentKind.Orchestration]: "Orchestration",
} as const;

const EVIDENCE_LABELS = {
  [AgentComponentInvocationEvidenceClass.TranscriptSnapshot]:
    "Transcript snapshot",
  [AgentComponentInvocationEvidenceClass.CollectorSnapshot]:
    "Collector snapshot",
  [AgentComponentInvocationEvidenceClass.RepositoryCommit]: "Repository commit",
  [AgentComponentInvocationEvidenceClass.PackMembership]: "Pack membership",
  [AgentComponentInvocationEvidenceClass.OtelCounter]: "OTel counter",
  [AgentComponentInvocationEvidenceClass.None]: "No exact evidence",
} as const;

function statusChipVariant(
  status: AgentComponentInvocationReadRow["status"]
): "success" | "warning" | "muted" {
  if (status === AgentComponentInvocationAttributionStatus.Matched) {
    return "success";
  }
  if (
    status === AgentComponentInvocationAttributionStatus.Ambiguous ||
    status === AgentComponentInvocationAttributionStatus.Unmatched
  ) {
    return "warning";
  }
  return "muted";
}

function shortIdentifier(value: string): string {
  return value.length <= 16
    ? value
    : `${value.slice(0, 10)}…${value.slice(-4)}`;
}

const INVOCATION_COLUMNS = [
  { id: "context", label: "Context" },
  { id: "revision", label: "Revision" },
  { id: "status", label: "Status" },
  { id: "source", label: "Evidence source" },
] satisfies readonly GridTableV2Column[];

const INVOCATION_GRID_TEMPLATE_COLUMNS =
  "minmax(240px,1.1fr) minmax(220px,0.9fr) 220px 132px minmax(280px,1fr)";

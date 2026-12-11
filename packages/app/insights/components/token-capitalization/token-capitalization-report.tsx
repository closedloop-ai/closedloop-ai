"use client";

import {
  formatUtcDateRange,
  formatUtcDateTime,
} from "@repo/app/shared/lib/date-utils";
import {
  formatCost,
  formatNumber,
  formatTokenCount,
} from "@repo/app/shared/lib/format-utils";
import { Button } from "@repo/design-system/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/design-system/components/ui/dialog";
import { MetadataPanel } from "@repo/design-system/components/ui/metadata-panel";
import { InfoHint } from "@repo/design-system/components/ui/primitives/info-hint";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@repo/design-system/components/ui/tabs";
import { TimeSeriesAreaChart } from "@repo/design-system/components/ui/time-series-area-chart";
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ProjectRecognitionEvidence } from "./report-accounting-evidence";
import { ReportActivityEvidence } from "./report-activity-evidence";
import { ReportBreakdown, type ReportBreakdownRow } from "./report-breakdown";
import { ReportGrid } from "./report-grid";
import { ReportHierarchy } from "./report-hierarchy";
import {
  countUsageEvents,
  describeProject,
  filterActivities,
  formatTotalCost,
  type ReportActivity,
  type ReportArtifact,
  ReportCostBasis,
  type ReportData,
  type ReportFilters,
  ReportState,
  ReportUsageGrain,
  resolveAccount,
  resolveReportWindow,
  Treatment,
  totalActivities,
  treatmentLabels,
} from "./report-model";
import { phaseCostSegments } from "./report-phase-bars";
import { ReportSection } from "./report-section";
import { ReportToolbar } from "./report-toolbar";

export type TokenCapitalizationReportProps = {
  data: ReportData | null;
  filters: ReportFilters;
  onFiltersChange: (filters: ReportFilters) => void;
  state: ReportState;
  previewControl?: ReactNode;
  exportControl?: ReactNode;
  windowControl?: ReactNode;
  unavailableDetail?: ReactNode;
};

export function TokenCapitalizationReport({
  data,
  filters,
  onFiltersChange,
  state,
  previewControl,
  exportControl,
  windowControl,
  unavailableDetail,
}: TokenCapitalizationReportProps) {
  const update = (next: Partial<ReportFilters>) => {
    const dependent: Partial<ReportFilters> = {};
    if (next.team !== undefined || next.projectId !== undefined) {
      dependent.epicId = "all";
      dependent.ticketId = "all";
      dependent.milestoneId = "all";
    }
    if (next.epicId !== undefined) {
      dependent.ticketId = "all";
    }
    onFiltersChange({ ...filters, ...dependent, ...next });
  };
  const hostWindowInvalid =
    windowControl !== undefined &&
    data !== null &&
    !resolveReportWindow(data, filters).valid;
  return (
    <div className="bg-background">
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b bg-background px-4 py-3">
        <div className="min-w-0">
          <h1 className="font-medium text-sm">Token capitalization</h1>
          <p className="truncate text-muted-foreground text-xs">
            AI service costs by team, project and activity, with the evidence
            behind their accounting treatment
          </p>
        </div>
        <MetadataPanel variant="bar">
          {windowControl}
          {previewControl}
          {exportControl}
        </MetadataPanel>
      </div>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4">
        {data ? (
          <ReportToolbar
            data={data}
            filters={filters}
            onChange={update}
            windowControlled={windowControl !== undefined}
          />
        ) : null}
        {state === ReportState.Loading ? <ReportLoading /> : null}
        {state === ReportState.Unavailable ||
        (!data && state !== ReportState.Loading) ||
        (hostWindowInvalid && state !== ReportState.Loading) ? (
          <ReportSection
            description="Accounting evidence and usage costs could not be loaded together. No amounts have been inferred."
            descriptionVisible
            title="Report unavailable"
          >
            {unavailableDetail}
          </ReportSection>
        ) : null}
        {data &&
        state !== ReportState.Loading &&
        state !== ReportState.Unavailable &&
        resolveReportWindow(data, filters).valid ? (
          <ReportBody
            data={data}
            empty={state === ReportState.Empty}
            filters={filters}
            onChange={update}
          />
        ) : null}
        {data &&
        windowControl === undefined &&
        state !== ReportState.Loading &&
        state !== ReportState.Unavailable &&
        !resolveReportWindow(data, filters).valid ? (
          <ReportSection
            description="From must be earlier than To. No totals are calculated for an invalid range."
            descriptionVisible
            title="Choose a valid UTC time window"
          >
            <p className="text-sm">
              The start is inclusive and the end is exclusive.
            </p>
          </ReportSection>
        ) : null}
      </div>
    </div>
  );
}

function ReportBody({
  data,
  filters,
  onChange,
  empty,
}: {
  data: ReportData;
  filters: ReportFilters;
  onChange: (next: Partial<ReportFilters>) => void;
  empty: boolean;
}) {
  const rows = empty ? [] : filterActivities(data, filters);
  const treatmentUnavailable = data.financeReviews.length === 0;
  const selectedProject = data.projects.find(
    (project) => project.id === filters.projectId
  );
  const phases = [...new Set(data.activities.map((row) => row.phase))];
  return (
    <>
      <ReportSourceSummary data={data} rows={rows} />
      <Tabs className="gap-5" defaultValue="overview">
        <TabsList
          aria-label="Report views"
          className="h-auto max-w-full flex-wrap justify-start"
        >
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="activity">Activity evidence</TabsTrigger>
          <TabsTrigger value="accounting">Accounting evidence</TabsTrigger>
        </TabsList>
        <TabsContent className="space-y-5" value="overview">
          <ReportHierarchy
            data={data}
            filters={filters}
            onChange={onChange}
            rows={rows}
          />
          <div className="grid items-start gap-5 xl:grid-cols-2">
            <ReportSection
              className="border-0 bg-transparent py-0 shadow-none [&_[data-slot=card-header]]:px-0"
              contentClassName="px-0"
              description="Activity describes what the AI service did. The capitalization decision also requires direct attribution, a qualifying project window and supportable evidence."
              descriptionVisible
              title="Activity phases"
            >
              <ReportBreakdown
                rows={phases
                  .filter((phase) => rows.some((row) => row.phase === phase))
                  .map((phase) => ({
                    ...rollupRow(
                      phase,
                      phase,
                      rows.filter((row) => row.phase === phase),
                      () => onChange({ phase })
                    ),
                    segments: phaseCostSegments(
                      rows.filter((row) => row.phase === phase),
                      phases
                    ),
                  }))}
                showTreatment={false}
                totalLabel="Phase total"
                treatmentUnavailable={data.financeReviews.length === 0}
              />
            </ReportSection>
            <ReportSection
              className="border-0 bg-transparent py-0 shadow-none [&_[data-slot=card-header]]:px-0"
              contentClassName="px-0"
              description={
                data.costBasis === ReportCostBasis.Estimated
                  ? "Usage cost is estimated from recorded token events and model pricing, not vendor invoices."
                  : "Direct activity costs reconcile to the detail below."
              }
              descriptionVisible
              title="AI service costs over time"
            >
              <div className="h-64">
                <TimeSeriesAreaChart
                  allowDecimals
                  points={trendPoints(rows, phases, treatmentUnavailable)}
                  resetKey={JSON.stringify(filters)}
                  series={
                    treatmentUnavailable
                      ? phases.map((phase) => ({ key: phase, label: phase }))
                      : treatmentOrder.map((treatment) => ({
                          key: treatment,
                          label: treatmentLabels[treatment],
                        }))
                  }
                  valueFormatter={formatCost}
                />
              </div>
            </ReportSection>
          </div>
        </TabsContent>
        <TabsContent value="activity">
          <ReportActivityEvidence
            data={data}
            filters={filters}
            key={JSON.stringify(filters)}
            renderArtifact={(id) => (
              <ArtifactDialog
                artifact={data.artifacts.find((artifact) => artifact.id === id)}
              />
            )}
            rows={rows}
          />
        </TabsContent>
        <TabsContent className="space-y-5" value="accounting">
          <ReportSection
            description="Activity classification, cost attribution and recognition evidence are separate dated records. Finance decides treatment; tokens do not establish eligibility."
            descriptionVisible
            title="Accounting treatment"
          >
            <p className="text-sm">{data.policyNote}</p>
            <div className="mt-3">
              <PolicyDialog data={data} />
            </div>
          </ReportSection>
          {selectedProject ? (
            <ReportSection
              actions={
                <Button
                  onClick={() => onChange({ projectId: "all" })}
                  size="sm"
                  variant="ghost"
                >
                  All projects
                </Button>
              }
              description={describeProject(selectedProject)}
              title={selectedProject.name}
            >
              <ProjectRecognitionEvidence
                records={data.recognitionEvidence.filter(
                  (record) => record.projectId === selectedProject.id
                )}
                renderArtifact={(id) => (
                  <ArtifactDialog
                    artifact={data.artifacts.find(
                      (artifact) => artifact.id === id
                    )}
                  />
                )}
              />
              <div className="mt-4 flex flex-wrap gap-2">
                {[
                  selectedProject.authorizationArtifactId,
                  ...selectedProject.artifactIds,
                ]
                  .filter((id): id is string => id !== null)
                  .map((id) => (
                    <ArtifactDialog
                      artifact={data.artifacts.find(
                        (artifact) => artifact.id === id
                      )}
                      key={id}
                    />
                  ))}
              </div>
            </ReportSection>
          ) : null}
          <ReportSection
            description="Costs use the mapping effective on the activity date. Stable activity codes preserve comparisons when the chart of accounts changes."
            title="Accounting codes by period"
          >
            <ReportBreakdown
              rows={accountRows(data, rows)}
              totalLabel="Accounting period total"
              treatmentUnavailable={treatmentUnavailable}
            />
          </ReportSection>
          {data.sharedFees.length > 0 || data.prepaids.length > 0 ? (
            <CostBasis data={data} empty={empty} filters={filters} />
          ) : null}
          {data.mappings.length > 0 ? (
            <ReportSection
              description="Illustrative company codes, configurable by finance. Effective dates and policy versions preserve the historical treatment; unmapped costs remain in review."
              title="Activity to accounting code mapping"
            >
              <ReportGrid
                columns={[
                  { id: "treatment", label: "Treatment" },
                  { id: "account", label: "GL account" },
                  { id: "effective", label: "Effective from" },
                  { id: "version", label: "Version" },
                ]}
                label="Activity code / description"
                rows={data.mappings.map((mapping) => ({
                  id: mapping.id,
                  label: (
                    <span>
                      {mapping.activityCode}
                      <span className="block text-muted-foreground text-xs">
                        {mapping.activityLabel}
                      </span>
                    </span>
                  ),
                  values: {
                    treatment: treatmentLabels[mapping.treatment],
                    account: `${mapping.accountCode} · ${mapping.accountName}`,
                    effective: `${mapping.effectiveFrom} to ${mapping.effectiveTo ?? "current"}`,
                    version: mapping.version,
                  },
                }))}
              />
            </ReportSection>
          ) : null}
        </TabsContent>
      </Tabs>
      <p className="text-muted-foreground text-xs">
        Reference:{" "}
        <a
          className="underline underline-offset-4"
          href={deloitteUrl}
          rel="noreferrer"
          target="_blank"
        >
          Deloitte: Accounting for AI costs associated with internal-use
          software development
        </a>
        . Source records and accounting evidence are retained in the workbook.
      </p>
    </>
  );
}

function ReportSourceSummary({
  data,
  rows,
}: {
  data: ReportData;
  rows: ReportActivity[];
}) {
  const totals = totalActivities(rows);
  const dates = rows.map((row) => row.usageTimestamp).sort();
  const estimated = data.costBasis === ReportCostBasis.Estimated;
  return (
    <div className="space-y-4 py-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="font-medium text-sm">
            {data.dataLabel ?? "Report data"}
          </p>
          <p className="text-muted-foreground text-sm">
            {[
              ...new Set(rows.map((row) => row.repoFullName).filter(Boolean)),
            ].join(" · ")}
          </p>
          {dates.length > 0 ? (
            <p className="text-muted-foreground text-sm">
              Recorded usage ·{" "}
              {formatUtcDateRange(
                new Date(dates[0]),
                new Date(dates.at(-1) ?? dates[0])
              )}
            </p>
          ) : (
            <p className="text-muted-foreground text-sm">
              No activity in this scope.
            </p>
          )}
        </div>
        <PolicyDialog data={data} />
      </div>
      <p className="max-w-3xl text-sm leading-relaxed">
        {estimated
          ? "Usage cost is estimated from recorded token events and model pricing, not vendor invoices."
          : "Direct activity costs reconcile to the detail below."}
      </p>
      <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2 border-y py-3 text-sm tabular-nums">
        <span className="font-medium">
          {estimated ? "Estimated AI cost" : "Accounting treatment"} ·{" "}
          {formatTotalCost(totals)}
        </span>
        <span className="inline-flex items-center gap-2">
          {formatTokenCount(totals.tokens)} tokens
          <InfoHint label="Total tokens">
            Input tokens + Output tokens + Cache-read tokens + Cache-write
            tokens
          </InfoHint>
        </span>
        <span>
          {formatNumber(countUsageEvents(rows))}{" "}
          {data.usageGrain === ReportUsageGrain.RecordedUsageEvent
            ? "usage events"
            : "recorded turns"}
        </span>
        <span>
          {formatNumber(new Set(rows.map((row) => row.sessionId)).size)}{" "}
          sessions
        </span>
      </div>
      <div className="space-y-1 text-sm">
        {rows.length > 0 && rows.every((row) => row.projectId === null) ? (
          <p>
            Verified product project attribution is not present in this captured
            source.
          </p>
        ) : null}
        {data.financeReviews.length === 0 ? (
          <p>Accounting treatment not reviewed</p>
        ) : (
          <p>
            {treatmentOrder
              .map(
                (treatment) =>
                  `${treatmentLabels[treatment]} ${money(totals[treatment])}`
              )
              .join(" · ")}
          </p>
        )}
      </div>
    </div>
  );
}

function ArtifactDialog({
  artifact,
}: {
  artifact: ReportArtifact | undefined;
}) {
  if (!artifact) {
    return (
      <span className="text-muted-foreground text-xs">
        Artifact unavailable
      </span>
    );
  }
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          className="h-auto max-w-full justify-start whitespace-normal text-left"
          size="sm"
          variant="ghost"
        >
          <span>
            {artifact.key ? (
              <>
                <span className="block">{artifact.key}</span>
                {artifact.sourceTitleAvailable !== false &&
                artifact.title !== artifact.key ? (
                  <span className="block text-muted-foreground text-xs">
                    {artifact.title}
                  </span>
                ) : null}
              </>
            ) : (
              artifact.title
            )}
          </span>
          <ChevronRightIcon aria-hidden className="size-3" />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{artifact.title}</DialogTitle>
          <DialogDescription>
            {artifact.kind}
            {artifact.sourceSystem ? ` · ${artifact.sourceSystem}` : ""}
          </DialogDescription>
        </DialogHeader>
        <dl className="grid gap-4 sm:grid-cols-2">
          {artifact.key ? (
            <div>
              <dt className="text-muted-foreground text-xs">Key</dt>
              <dd className="mt-1 text-sm">{artifact.key}</dd>
            </div>
          ) : null}
          {artifact.version ? (
            <div>
              <dt className="text-muted-foreground text-xs">Version</dt>
              <dd className="mt-1 text-sm">{artifact.version}</dd>
            </div>
          ) : null}
          {artifact.updatedAt ? (
            <div>
              <dt className="text-muted-foreground text-xs">
                Updated at source
              </dt>
              <dd className="mt-1 text-sm">
                {formatUtcDateTime(artifact.updatedAt)}
              </dd>
            </div>
          ) : null}
          {artifact.firstObservedAt ? (
            <div>
              <dt className="text-muted-foreground text-xs">First observed</dt>
              <dd className="mt-1 text-sm">
                {formatUtcDateTime(artifact.firstObservedAt)}
              </dd>
            </div>
          ) : null}
          {artifact.observedAt ? (
            <div>
              <dt className="text-muted-foreground text-xs">Last observed</dt>
              <dd className="mt-1 text-sm">
                {formatUtcDateTime(artifact.observedAt)}
              </dd>
            </div>
          ) : null}
        </dl>
        {artifact.content ? (
          <p className="text-sm leading-relaxed">{artifact.content}</p>
        ) : null}
        {artifact.url ? (
          <Button asChild className="w-fit" size="sm" variant="outline">
            <a href={artifact.url} rel="noreferrer" target="_blank">
              Open source record
            </a>
          </Button>
        ) : null}
        <p className="text-muted-foreground text-xs">
          Source record: {artifact.id}
        </p>
      </DialogContent>
    </Dialog>
  );
}

function PolicyDialog({ data }: { data: ReportData }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          {data.policyBasis}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Report accounting basis</DialogTitle>
          <DialogDescription>
            {data.policyBasis} · Effective{" "}
            {formatUtcDateTime(data.policyEffectiveFrom)}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm">{data.policyNote}</p>
        <p className="text-muted-foreground text-xs">
          Report policy version: {data.policyVersion}
        </p>
        <p className="text-sm">
          Activity classification, cost attribution and recognition evidence are
          separate dated records. Finance decides treatment; tokens do not
          establish eligibility.
        </p>
      </DialogContent>
    </Dialog>
  );
}

function CostBasis({
  data,
  filters,
  empty,
}: {
  data: ReportData;
  filters: ReportFilters;
  empty: boolean;
}) {
  const window = resolveReportWindow(data, filters);
  const fees = empty
    ? []
    : data.sharedFees.filter(
        (fee) =>
          (filters.team === "all" || fee.team === filters.team) &&
          Date.parse(fee.usageTimestamp) >= window.start &&
          Date.parse(fee.usageTimestamp) < window.end
      );
  return (
    <ReportSection
      description="Context outside the direct-activity population. Shared access fees stay at team level; unused credits remain prepaid, separate from incurred service costs."
      title="Vendor arrangement reconciliation"
    >
      <div className="space-y-5">
        <div>
          <h3 className="mb-2 font-medium text-sm">Shared subscriptions</h3>
          <ReportBreakdown
            rows={fees.map((fee) => ({
              id: fee.id,
              label: `${fee.description} · ${fee.team}`,
              description: `${fee.billingId} · ${fee.usageTimestamp} · GL ${fee.accountCode}`,
              totals: {
                costCents: fee.costCents,
                tokens: 0,
                capitalizable: 0,
                expense: fee.costCents,
                review: 0,
                pricedRows: 1,
                unpricedRows: 0,
              },
            }))}
            showTokens={false}
            totalLabel="Shared subscription total"
          />
          <p className="mt-2 text-muted-foreground text-xs">
            Team and time scope apply. Project, epic, ticket, milestone, phase
            and treatment filters do not allocate shared fees to projects.
            Allocating fixed access cost by token share does not establish
            direct attribution.
          </p>
        </div>
        <Dialog>
          <DialogTrigger asChild>
            <Button size="sm" variant="outline">
              View prepaid credit roll-forward
            </Button>
          </DialogTrigger>
          <DialogContent className="flex flex-col overflow-y-auto" size="large">
            <DialogHeader>
              <DialogTitle>Prepaid credit roll-forward</DialogTitle>
              <DialogDescription>
                Whole organization · fixed accounting month. Separate from the
                selected turn window.
              </DialogDescription>
            </DialogHeader>{" "}
            <ReportGrid
              columns={[
                { id: "opening", label: "Opening prepaid", numeric: true },
                { id: "additions", label: "Purchased", numeric: true },
                { id: "consumed", label: "Services consumed", numeric: true },
                { id: "closing", label: "Closing prepaid", numeric: true },
              ]}
              label="Arrangement / period"
              rows={
                empty
                  ? []
                  : data.prepaids.map((prepaid) => ({
                      id: prepaid.id,
                      label: `${prepaid.description} · ${prepaid.period}`,
                      values: {
                        opening: money(prepaid.openingCents),
                        additions: money(prepaid.additionsCents),
                        consumed: money(prepaid.consumedCents),
                        closing: money(prepaid.closingCents),
                      },
                    }))
              }
            />
            <p className="mt-2 text-muted-foreground text-xs">
              Fixed accounting-month context; report filters do not change this
              balance. Consumed prepaid services are already included in
              activity detail. Do not add consumption again. Unused balances are
              neither development cost nor current expense.
            </p>
          </DialogContent>
        </Dialog>
      </div>
    </ReportSection>
  );
}

function ReportLoading() {
  return (
    <div
      aria-label="Loading accounting report"
      className="space-y-4"
      role="status"
    >
      <Skeleton className="h-48 w-full" />
      <Skeleton className="h-64 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
function money(cents: number) {
  return formatCost(cents / 100);
}
function rollupRow(
  id: string,
  label: string,
  rows: ReportActivity[],
  onClick: () => void
): ReportBreakdownRow {
  return {
    id,
    label: (
      <Button
        className="h-auto whitespace-normal text-left"
        onClick={onClick}
        size="sm"
        variant="ghost"
      >
        {label}
        <ChevronRightIcon aria-hidden className="size-3" />
      </Button>
    ),
    totals: totalActivities(rows),
  };
}
function trendPoints(
  rows: ReportActivity[],
  phases: string[],
  treatmentUnavailable: boolean
) {
  return [...new Set(rows.map((row) => row.usageTimestamp.slice(0, 10)))]
    .sort()
    .map((date) => {
      const dayRows = rows.filter(
        (row) => row.usageTimestamp.slice(0, 10) === date
      );
      if (treatmentUnavailable) {
        return {
          date,
          values: Object.fromEntries(
            phaseCostSegments(dayRows, phases).map((segment) => [
              segment.key,
              segment.value / 100,
            ])
          ),
        };
      }
      const totals = totalActivities(dayRows);
      return {
        date,
        values: Object.fromEntries(
          treatmentOrder.map((treatment) => [
            treatment,
            totals[treatment] / 100,
          ])
        ),
      };
    });
}

function accountRows(
  data: ReportData,
  rows: ReportActivity[]
): ReportBreakdownRow[] {
  const groups = new Map<string, ReportActivity[]>();
  for (const row of rows) {
    const mapping = resolveAccount(data, row);
    const key = `${row.usageTimestamp.slice(0, 7)} / ${mapping?.accountCode ?? "Unmapped"} / ${row.activityCode ?? "Unassigned"}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups].map(([key, activities]) => {
    const mapping = resolveAccount(data, activities[0]);
    return {
      id: key,
      label: key.split(" / ").slice(0, 2).join(" / "),
      description: `${activities[0].activityCode ?? "Unassigned"} · ${mapping?.version ?? "Pending review"}`,
      totals: totalActivities(activities),
    };
  });
}

const treatmentOrder = [
  Treatment.Capitalizable,
  Treatment.Expense,
  Treatment.Review,
];
const deloitteUrl =
  "https://dart.deloitte.com/USDART/home/publications/deloitte/industry/technology/accounting-ai-costs-associated-internal-use-software-development";

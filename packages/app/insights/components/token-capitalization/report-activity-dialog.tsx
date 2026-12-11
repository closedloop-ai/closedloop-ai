"use client";

import { formatUtcDateTime } from "@repo/app/shared/lib/date-utils";
import {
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
import { MetadataSection } from "@repo/design-system/components/ui/metadata-panel";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@repo/design-system/components/ui/tabs";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { TurnAccountingEvidence } from "./report-accounting-evidence";
import {
  type AccountMapping,
  countUsageEvents,
  filterActivities,
  formatActivityCost,
  formatTotalCost,
  type ReportActivity,
  ReportCostBasis,
  type ReportData,
  type ReportFilters,
  ReportUsageGrain,
  resolveAccount,
  totalActivities,
  treatmentLabels,
} from "./report-model";

export function ReportActivityDialog({
  activity,
  data,
  filters,
  renderArtifact,
}: {
  activity: ReportActivity;
  data: ReportData;
  filters: ReportFilters;
  renderArtifact: (id: string) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const project = data.projects.find((item) => item.id === activity.projectId);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger asChild>
        <Button
          className="h-auto justify-start whitespace-normal px-0 text-left"
          size="sm"
          variant="ghost"
        >
          <span>
            {activity.description}
            <span className="mt-1 block text-muted-foreground text-xs">
              {project?.name ?? activity.repoFullName ?? "Unassigned project"}
            </span>
          </span>
          <ChevronRightIcon aria-hidden className="size-3 shrink-0" />
        </Button>
      </DialogTrigger>
      <DialogContent className="flex flex-col overflow-y-auto" size="large">
        {open ? (
          <ActivityDetail
            activity={activity}
            data={data}
            filters={filters}
            renderArtifact={renderArtifact}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ActivityDetail({
  activity,
  data,
  filters,
  renderArtifact,
}: {
  activity: ReportActivity;
  data: ReportData;
  filters: ReportFilters;
  renderArtifact: (id: string) => ReactNode;
}) {
  const project = data.projects.find((item) => item.id === activity.projectId);
  const account = resolveAccount(data, activity);
  const ticket = data.tickets.find((item) => item.id === activity.ticketId);
  const milestone = data.milestones.find(
    (item) => item.id === activity.milestoneId
  );
  const epic = data.epics.find((item) => item.id === activity.epicId);
  const sessionRows = data.activities.filter(
    (row) => row.sessionId === activity.sessionId
  );
  const included = filterActivities(data, {
    ...filters,
    team: "all",
    projectId: "all",
    epicId: "all",
    ticketId: "all",
    milestoneId: "all",
    phase: "all",
    treatment: "all",
  }).filter((row) => row.sessionId === activity.sessionId);
  const artifactIds = [
    ...new Set([
      ...(project
        ? [project.authorizationArtifactId, ...project.artifactIds].filter(
            (id): id is string => id !== null
          )
        : []),
      ...(epic?.artifactIds ?? []),
      ...(milestone?.artifactIds ?? []),
      ...(ticket ? [ticket.artifactId] : []),
      ...activity.artifactIds,
    ]),
  ];
  const usageLabel =
    data.usageGrain === ReportUsageGrain.RecordedUsageEvent
      ? "usage events"
      : "recorded turns";
  const relatedIds = (activity.relatedArtifactIds ?? []).filter(
    (id) => !artifactIds.includes(id)
  );
  return (
    <>
      <DialogHeader>
        <DialogTitle>{activity.description}</DialogTitle>
        <DialogDescription>
          {project?.name ?? "Unassigned project"} ·{" "}
          {formatUtcDateTime(activity.usageTimestamp)}
        </DialogDescription>
      </DialogHeader>
      <Tabs defaultValue="usage" key={activity.turnId}>
        <TabsList className="h-auto w-full flex-wrap justify-start">
          <TabsTrigger value="usage">Activity and usage</TabsTrigger>
          <TabsTrigger value="accounting">Accounting evidence</TabsTrigger>
          <TabsTrigger value="source">Source usage</TabsTrigger>
          <TabsTrigger value="artifacts">Linked artifacts</TabsTrigger>
        </TabsList>
        <ActivityUsage
          account={account}
          activity={activity}
          data={data}
          epicName={epic?.name}
          milestoneName={milestone?.name}
          ticketName={ticket?.name}
        />
        <TabsContent className="pt-4" value="accounting">
          <TurnAccountingEvidence
            data={data}
            renderArtifact={renderArtifact}
            turnId={activity.turnId}
          />
        </TabsContent>
        <TabsContent className="space-y-5 pt-4" value="source">
          <MetadataSection separator>
            <h3 className="font-medium text-sm">Source records</h3>
            <dl className="grid gap-4 sm:grid-cols-2">
              <DetailFact label="Session" value={activity.sessionId} />
              <DetailFact label="Recorded usage" value={activity.turnId} />
              <DetailFact
                label="Exact source timestamp"
                value={activity.usageTimestamp}
              />
              <DetailFact
                label="Vendor usage record"
                value={activity.billingId ?? "Not connected"}
              />
              <DetailFact
                label="Source turn"
                value={activity.sourceTurnId ?? "Not recorded"}
              />
              <DetailFact
                label="Cost source"
                value={activity.costSource ?? "Not recorded"}
              />
              <DetailFact
                label="Finance review"
                value={
                  activity.reviewedBy
                    ? `${activity.reviewedBy} · ${activity.reviewedAt ? formatUtcDateTime(activity.reviewedAt) : "Date unavailable"}`
                    : "Pending review"
                }
              />
            </dl>
          </MetadataSection>
          <MetadataSection>
            <h3 className="font-medium text-sm">Available session usage</h3>
            <dl className="grid gap-4 sm:grid-cols-2">
              <DetailFact
                label="In reporting window"
                value={<UsageSummary label={usageLabel} rows={included} />}
              />
              <DetailFact
                label="Captured session context"
                value={<UsageSummary label={usageLabel} rows={sessionRows} />}
              />
            </dl>
          </MetadataSection>
          <MetadataSection separator>
            {sessionRows.map((row) => (
              <MetadataSection className="py-3" key={row.id}>
                <div className="flex flex-wrap justify-between gap-2 text-sm">
                  <time
                    dateTime={row.usageTimestamp}
                    title={row.usageTimestamp}
                  >
                    {formatUtcDateTime(row.usageTimestamp)}
                  </time>
                  <span className="text-muted-foreground">
                    {included.some((turn) => turn.turnId === row.turnId)
                      ? "Included in window"
                      : "Outside window"}
                  </span>
                </div>
                <p className="text-sm">{row.phase}</p>
                <p className="text-muted-foreground text-xs tabular-nums">
                  {row.turnId} ·{" "}
                  {formatTokenCount(totalActivities([row]).tokens)} tokens ·{" "}
                  {formatActivityCost(row.costCents)} ·{" "}
                  {treatmentLabels[row.treatment]}
                </p>
              </MetadataSection>
            ))}
          </MetadataSection>
        </TabsContent>
        <TabsContent className="space-y-4 pt-4" value="artifacts">
          <MetadataSection>
            <h3 className="font-medium text-sm">Linked to this usage record</h3>
            {artifactIds.length > 0 ? (
              <div className="flex flex-col items-start gap-2">
                {artifactIds.map((id) => (
                  <span key={id}>{renderArtifact(id)}</span>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">
                No direct artifact attribution is recorded.
              </p>
            )}
          </MetadataSection>
          {relatedIds.length > 0 ? (
            <MetadataSection separator>
              <h3 className="font-medium text-sm">
                Session artifact candidates
              </h3>
              <p className="text-muted-foreground text-sm">
                Observed in the source session. Attribution to this usage record
                is not verified.
              </p>
              <div className="flex flex-col items-start gap-2">
                {relatedIds.map((id) => (
                  <span key={id}>{renderArtifact(id)}</span>
                ))}
              </div>
            </MetadataSection>
          ) : null}
        </TabsContent>
      </Tabs>
    </>
  );
}

function ActivityUsage({
  activity,
  data,
  account,
  epicName,
  ticketName,
  milestoneName,
}: {
  activity: ReportActivity;
  data: ReportData;
  account: AccountMapping | undefined;
  epicName: string | undefined;
  ticketName: string | undefined;
  milestoneName: string | undefined;
}) {
  return (
    <TabsContent className="space-y-6 pt-4" value="usage">
      <MetadataSection>
        <h3 className="font-medium text-sm">Activity</h3>
        <dl className="grid gap-4 sm:grid-cols-2">
          <DetailFact label="Activity phase" value={activity.phase} />
          <DetailFact
            label="Activity code"
            value={activity.activityCode ?? "Unassigned"}
          />
          <DetailFact label="Actor" value={activity.actor} />
          <DetailFact
            label="Provider / model"
            value={`${activity.provider} / ${activity.model}`}
          />
          <DetailFact label="Epic" value={epicName ?? "Unassigned"} />
          <DetailFact label="Ticket" value={ticketName ?? "Unassigned"} />
          <DetailFact label="Milestone" value={milestoneName ?? "Unassigned"} />
          <DetailFact
            label="Recorded at"
            value={formatUtcDateTime(activity.usageTimestamp)}
          />
        </dl>
      </MetadataSection>
      <MetadataSection separator>
        <h3 className="font-medium text-sm">Usage</h3>
        <dl className="grid grid-cols-2 gap-4">
          <DetailFact
            label="Input tokens"
            value={formatNumber(activity.inputTokens)}
          />
          <DetailFact
            label="Output tokens"
            value={formatNumber(activity.outputTokens)}
          />
          <DetailFact
            label="Cache-read tokens"
            value={formatNumber(activity.cachedTokens)}
          />
          {activity.cacheWriteTokens === undefined ? null : (
            <DetailFact
              label="Cache-write tokens"
              value={formatNumber(activity.cacheWriteTokens)}
            />
          )}
          <DetailFact
            label="Total tokens"
            value={formatNumber(totalActivities([activity]).tokens)}
          />
          <DetailFact
            label={
              data.costBasis === ReportCostBasis.Estimated
                ? "Estimated AI cost"
                : "AI cost"
            }
            value={formatActivityCost(activity.costCents)}
          />
          <DetailFact
            label="Treatment"
            value={treatmentLabels[activity.treatment]}
          />
          <DetailFact
            label="Accounting mapping"
            value={
              account
                ? `${account.accountCode} · ${account.version}`
                : "Unmapped"
            }
          />
          <DetailFact
            label="Service arrangement"
            value={activity.arrangement ?? "Not connected"}
          />
        </dl>
      </MetadataSection>
    </TabsContent>
  );
}

function DetailFact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-1 break-words text-sm tabular-nums">{value}</dd>
    </div>
  );
}
function UsageSummary({
  rows,
  label,
}: {
  rows: ReportActivity[];
  label: string;
}) {
  const total = totalActivities(rows);
  return (
    <span>
      {formatNumber(countUsageEvents(rows))} {label} ·{" "}
      {formatTokenCount(total.tokens)} tokens · {formatTotalCost(total)}
    </span>
  );
}

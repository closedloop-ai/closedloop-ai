"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/design-system/components/ui/select";
import { ReportBreakdown } from "./report-breakdown";
import { groupReportTurns } from "./report-grouping";
import {
  type ReportActivity,
  ReportCostBasis,
  type ReportData,
  type ReportFilters,
  ReportGrouping,
} from "./report-model";
import { phaseCostSegments, ReportPhaseLegend } from "./report-phase-bars";
import { ReportSection } from "./report-section";

export function ReportHierarchy({
  data,
  rows,
  filters,
  onChange,
}: {
  data: ReportData;
  rows: ReportActivity[];
  filters: ReportFilters;
  onChange: (next: Partial<ReportFilters>) => void;
}) {
  const grouping = filters.groupBy ?? ReportGrouping.Project;
  const groups = groupReportTurns(data, rows, grouping);
  const phases = [...new Set(data.activities.map((row) => row.phase))];
  return (
    <ReportSection
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground text-xs">Group by</span>
          <Select
            onValueChange={(value) => {
              if (isReportGrouping(value)) {
                onChange({ groupBy: value });
              }
            }}
            value={grouping}
          >
            <SelectTrigger aria-label="Group by" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {groupingOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            onClick={() =>
              onChange({
                team: "all",
                projectId: "all",
                epicId: "all",
                ticketId: "all",
                milestoneId: "all",
              })
            }
            size="sm"
            variant="ghost"
          >
            Clear group scope
          </Button>
        </div>
      }
      description="Choose one grouping of the same included turns. Exact costs stay in the total row; unassigned work remains visible."
      descriptionVisible
      title="Cost breakdown"
    >
      <div className="mb-3 space-y-2">
        <p className="text-muted-foreground text-sm">
          Bar lengths compare cost within each breakdown; hover or focus for
          exact values.
        </p>
        <ReportPhaseLegend
          onSelect={(phase) => onChange({ phase })}
          phases={phases}
        />
        {data.provenance ? (
          <p className="text-muted-foreground text-sm">
            Local workflow phase inference is operational context, not a
            finance-approved accounting activity classification.
          </p>
        ) : null}
        <p className="text-right text-muted-foreground text-xs">
          {data.costBasis === ReportCostBasis.Estimated
            ? "Estimated AI cost"
            : "AI cost"}{" "}
          · USD
        </p>
      </div>
      <ReportBreakdown
        rows={groups.map((group) => ({
          id: group.id,
          label: (
            <Button
              className="h-auto whitespace-normal text-left"
              onClick={() => onChange(groupScope(grouping, group.id))}
              size="sm"
              variant="ghost"
            >
              {group.name}
            </Button>
          ),
          description: group.description,
          totals: group.totals,
          segments: phaseCostSegments(group.activities, phases),
        }))}
        showTreatment={false}
        totalLabel="Grouped total"
        treatmentUnavailable={data.financeReviews.length === 0}
      />
    </ReportSection>
  );
}

function groupScope(
  grouping: ReportGrouping,
  id: string
): Partial<ReportFilters> {
  switch (grouping) {
    case ReportGrouping.Team:
      return { team: id, projectId: "all" };
    case ReportGrouping.Project:
      return { projectId: id };
    case ReportGrouping.Epic:
      return { epicId: id };
    case ReportGrouping.Ticket:
      return { ticketId: id };
    case ReportGrouping.Milestone:
      return { milestoneId: id };
    default: {
      const exhaustiveGrouping: never = grouping;
      return exhaustiveGrouping;
    }
  }
}
function isReportGrouping(value: string): value is ReportGrouping {
  return Object.values(ReportGrouping).some((grouping) => grouping === value);
}
const groupingOptions = [
  { value: ReportGrouping.Team, label: "Team" },
  { value: ReportGrouping.Project, label: "Project" },
  { value: ReportGrouping.Epic, label: "Epic" },
  { value: ReportGrouping.Ticket, label: "Ticket" },
  { value: ReportGrouping.Milestone, label: "Milestone" },
];

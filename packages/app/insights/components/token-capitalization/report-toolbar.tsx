"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { GridTableToolbar } from "@repo/design-system/components/ui/grid-table-toolbar";
import {
  MetadataPanel,
  MetadataSection,
} from "@repo/design-system/components/ui/metadata-panel";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/design-system/components/ui/select";
import {
  type ReportData,
  type ReportFilters,
  resolveReportWindow,
  Treatment,
  treatmentLabels,
  UNASSIGNED_GROUP_ID,
} from "./report-model";
import { ReportWindowControls } from "./report-window-controls";

export function ReportToolbar({
  data,
  filters,
  onChange,
  windowControlled = false,
}: {
  data: ReportData;
  filters: ReportFilters;
  onChange: (next: Partial<ReportFilters>) => void;
  windowControlled?: boolean;
}) {
  const teams = [
    ...new Set(
      data.projects
        .map((project) => project.team)
        .filter((team): team is string => team !== null)
    ),
  ];
  const projects = data.projects.filter(
    (project) => filters.team === "all" || filters.team === project.team
  );
  const phases = [...new Set(data.activities.map((row) => row.phase))];
  const scopes = [
    { label: "Epic", value: scopeLabel(filters.epicId, data.epics) },
    { label: "Ticket", value: scopeLabel(filters.ticketId, data.tickets) },
    {
      label: "Milestone",
      value: scopeLabel(filters.milestoneId, data.milestones),
    },
  ].filter((scope) => scope.value !== null);
  return (
    <GridTableToolbar
      activeFilters={
        scopes.length > 0 ? (
          <MetadataPanel variant="bar">
            <dl className="flex flex-wrap gap-x-6 gap-y-2">
              {scopes.map((scope) => (
                <MetadataSection key={scope.label} layout="horizontal">
                  <dt className="text-muted-foreground text-xs">
                    {scope.label}
                  </dt>
                  <dd className="text-sm">{scope.value}</dd>
                </MetadataSection>
              ))}
            </dl>
          </MetadataPanel>
        ) : undefined
      }
      leading={
        windowControlled ? undefined : (
          <ReportWindowControls
            filters={filters}
            onChange={onChange}
            window={resolveReportWindow(data, filters)}
          />
        )
      }
      primary={
        <>
          {teams.length > 0 ? (
            <ReportSelect
              label="Team"
              onChange={(team) => onChange({ team, projectId: "all" })}
              options={[
                { value: "all", label: "All teams" },
                ...teams.map((team) => ({ value: team, label: team })),
              ]}
              value={filters.team}
            />
          ) : null}
          {projects.length > 0 ? (
            <ReportSelect
              label="Project"
              onChange={(projectId) => onChange({ projectId })}
              options={[
                { value: "all", label: "All projects" },
                ...projects.map((project) => ({
                  value: project.id,
                  label: project.name,
                })),
              ]}
              value={filters.projectId}
            />
          ) : null}
          <ReportSelect
            label="Activity phase"
            onChange={(phase) => onChange({ phase })}
            options={[
              { value: "all", label: "All activity phases" },
              ...phases.map((phase) => ({ value: phase, label: phase })),
            ]}
            value={filters.phase}
          />
          <ReportSelect
            label="Treatment"
            onChange={(treatment) => onChange({ treatment })}
            options={[
              { value: "all", label: "All treatments" },
              ...treatmentOptions(data),
            ]}
            value={filters.treatment}
          />
          <Button
            onClick={() =>
              onChange({
                team: "all",
                projectId: "all",
                epicId: "all",
                ticketId: "all",
                milestoneId: "all",
                phase: "all",
                treatment: "all",
              })
            }
            size="sm"
            variant="ghost"
          >
            Clear filters
          </Button>
        </>
      }
    />
  );
}

function ReportSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <Select onValueChange={onChange} value={value}>
      <SelectTrigger aria-label={label} className="max-w-full" size="sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
function scopeLabel(
  id: string | undefined,
  records: { id: string; name: string }[]
): string | null {
  if (!id || id === "all") {
    return null;
  }
  if (id === UNASSIGNED_GROUP_ID) {
    return "Unassigned";
  }
  return records.find((record) => record.id === id)?.name ?? "Unavailable";
}
function treatmentOptions(data: ReportData) {
  const present = new Set(data.activities.map((row) => row.treatment));
  return [Treatment.Capitalizable, Treatment.Expense, Treatment.Review]
    .filter((value) => present.has(value))
    .map((value) => ({ value, label: treatmentLabels[value] }));
}

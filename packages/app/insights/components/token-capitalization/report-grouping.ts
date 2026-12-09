import {
  describeProject,
  type ReportActivity,
  type ReportData,
  ReportGrouping,
  type ReportTotals,
  reportGroupKey,
  totalActivities,
  UNASSIGNED_GROUP_ID,
} from "./report-model";

export type ReportGroup = {
  id: string;
  name: string;
  description: string;
  totals: ReportTotals;
  activities: ReportActivity[];
};

export function groupReportTurns(
  data: ReportData,
  rows: ReportActivity[],
  grouping: ReportGrouping
): ReportGroup[] {
  const partitions = new Map<string, ReportActivity[]>();
  for (const row of rows) {
    const id = reportGroupKey(data, row, grouping);
    const group = partitions.get(id);
    if (group) {
      group.push(row);
    } else {
      partitions.set(id, [row]);
    }
  }
  return [...partitions].map(([id, turns]) => ({
    id,
    ...groupDescription(data, id, grouping),
    totals: totalActivities(turns),
    activities: turns,
  }));
}

function groupDescription(
  data: ReportData,
  id: string,
  grouping: ReportGrouping
): { name: string; description: string } {
  if (id === UNASSIGNED_GROUP_ID) {
    return {
      name: `Unassigned ${grouping}`,
      description:
        "Attribution needs review; these turns remain included exactly once.",
    };
  }
  if (grouping === ReportGrouping.Team) {
    return { name: id, description: "All included project turns in this team" };
  }
  if (grouping === ReportGrouping.Project) {
    const project = data.projects.find((record) => record.id === id);
    return {
      name: project?.name ?? "Project details unavailable",
      description: project ? describeProject(project) : id,
    };
  }
  if (grouping === ReportGrouping.Epic) {
    const epic = data.epics.find((record) => record.id === id);
    return {
      name: epic?.name ?? "Epic details unavailable",
      description: `${id} · ${projectName(data, epic?.projectId)}`,
    };
  }
  if (grouping === ReportGrouping.Ticket) {
    const ticket = data.tickets.find((record) => record.id === id);
    return {
      name: ticket?.name ?? "Ticket details unavailable",
      description: `${id} · ${data.epics.find((epic) => epic.id === ticket?.epicId)?.name ?? "Unassigned epic"}`,
    };
  }
  const milestone = data.milestones.find((record) => record.id === id);
  return {
    name: milestone?.name ?? "Milestone details unavailable",
    description: milestone
      ? `${projectName(data, milestone.projectId)} · Due ${milestone.dueAt} · ${milestone.completedAt ? `Completed ${milestone.completedAt}` : "Not completed"}`
      : id,
  };
}

function projectName(data: ReportData, id: string | undefined): string {
  return (
    data.projects.find((project) => project.id === id)?.name ??
    "Project details unavailable"
  );
}

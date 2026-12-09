import {
  activityChangedFieldKey,
  fieldLabel,
} from "@repo/app/documents/components/feed-sidebar/sources/activity-snapshot";
import {
  type ActivityTimelineRow,
  ActivityTimelineRowKind,
} from "./activity-timeline";

export const ActivityBriefItemKind = {
  Row: "row",
  Fold: "fold",
} as const;

export type ActivityBriefItem =
  | { kind: typeof ActivityBriefItemKind.Row; row: ActivityTimelineRow }
  | {
      kind: typeof ActivityBriefItemKind.Fold;
      key: string;
      count: number;
      changed: readonly string[];
      unnamed: number;
    };

export const ACTIVITY_BRIEF_EDGE = 2;

export function activityBriefFoldLabel(
  item: Extract<ActivityBriefItem, { kind: typeof ActivityBriefItemKind.Fold }>
): string {
  const head = `Show ${item.count} events`;
  if (item.changed.length === 0) {
    return head;
  }
  const named = `${head}: changed ${item.changed.join(", ")}`;
  return item.unnamed > 0 ? `${named}, and ${item.unnamed} more` : named;
}

export function foldActivityBrief(
  rows: readonly ActivityTimelineRow[],
  edge: number = ACTIVITY_BRIEF_EDGE
): ActivityBriefItem[] {
  if (rows.length <= 2 * edge) {
    return rows.map(asRow);
  }
  return [
    ...rows.slice(0, edge).map(asRow),
    ...foldRun(rows.slice(edge, rows.length - edge)),
    ...rows.slice(rows.length - edge).map(asRow),
  ];
}

function asRow(row: ActivityTimelineRow): ActivityBriefItem {
  return { kind: ActivityBriefItemKind.Row, row };
}

function foldRun(run: readonly ActivityTimelineRow[]): ActivityBriefItem[] {
  if (run.length < 2) {
    return run.map(asRow);
  }
  const labels = run.map(changedLabel);
  const changed = [...new Set(labels.filter((label) => label !== null))];
  return [
    {
      kind: ActivityBriefItemKind.Fold,
      key: rowKey(run[0]),
      count: run.length,
      changed,
      unnamed: labels.filter((label) => label === null).length,
    },
  ];
}

function changedLabel(row: ActivityTimelineRow): string | null {
  if (row.kind !== ActivityTimelineRowKind.Activity) {
    return null;
  }
  const key = activityChangedFieldKey(row.item.event);
  return key === null ? null : fieldLabel(key);
}

function rowKey(row: ActivityTimelineRow | undefined): string {
  if (row === undefined) {
    return "fold";
  }
  return row.kind === ActivityTimelineRowKind.Activity ? row.item.id : row.id;
}

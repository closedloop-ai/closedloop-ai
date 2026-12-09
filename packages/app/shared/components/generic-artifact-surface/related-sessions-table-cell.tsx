"use client";

import {
  DISPLAYED_SESSION_STATUS,
  type DisplayedSessionStatus,
} from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import { resolveArtifactStatusMark } from "@repo/app/shared/lib/artifact-status-appearance";
import {
  formatDateTime,
  formatTimeOfDayOrMonthDay,
} from "@repo/app/shared/lib/date-utils";
import { getInitials } from "@repo/app/shared/lib/user-utils";
import { badgeVariants } from "@repo/design-system/components/ui/badge";
import {
  type TableReference,
  type TableReferenceInteraction,
  TableReferenceListCell,
} from "@repo/design-system/components/ui/table-cell-list-primitives";
import type { TableCellPrimitiveStateProps } from "@repo/design-system/components/ui/table-cell-primitives";

export const RELATED_SESSIONS_TABLE_EMPTY_TITLE = "No related sessions";

export type RelatedSessionTableItem = {
  id: string;
  sessionSlug: string;
  ownerName: string;
  ownerAvatarUrl?: string;
  status: DisplayedSessionStatus;
  rawStatus?: string | null;
  relationshipLabel: string;
  occurredAt: string;
} & TableReferenceInteraction;

export type RelatedSessionsTableCellProps = TableCellPrimitiveStateProps & {
  items: readonly RelatedSessionTableItem[];
  now?: Date | number;
  total?: number;
};

export function RelatedSessionsTableCell({
  items,
  now,
  total,
  ...stateProps
}: Readonly<RelatedSessionsTableCellProps>) {
  const references = items.map((item) => toChampionTableReference(item, now));
  const hiddenReferenceCount =
    total === undefined ? 0 : Math.max(0, total - items.length);

  return (
    <TableReferenceListCell
      emptyTitle={RELATED_SESSIONS_TABLE_EMPTY_TITLE}
      hiddenReferenceCount={hiddenReferenceCount}
      references={references}
      {...stateProps}
    />
  );
}

function toChampionTableReference(
  item: RelatedSessionTableItem,
  now?: Date | number
): TableReference {
  const facet = sessionStatusFacet(item.status, item.rawStatus);
  return toTableReference(item, now, {
    className: badgeVariants({
      variant: resolveArtifactStatusMark(facet).tone,
    }),
    statusLabel: artifactStatusLabel(facet),
  });
}

export function toRelatedSessionTableReference(
  item: RelatedSessionTableItem,
  now?: Date | number
): TableReference {
  return toTableReference(item, now);
}

function toTableReference(
  item: RelatedSessionTableItem,
  now?: Date | number,
  presentation?: Readonly<{ className: string; statusLabel: string }>
): TableReference {
  const identity = {
    avatarUrl: item.ownerAvatarUrl,
    className:
      presentation?.className ?? relatedSessionStatusClassName(item.status),
    id: item.id,
    initials: getInitials(item.ownerName),
    label: formatTimeOfDayOrMonthDay(item.occurredAt, { now }),
    tooltip: `${item.sessionSlug} · ${item.ownerName} · ${presentation?.statusLabel ?? SESSION_STATUS_LABELS[item.status]} · ${item.relationshipLabel} · Most recent interaction ${formatDateTime(item.occurredAt)}`,
  };
  if (item.onSelect) {
    return { ...identity, onSelect: item.onSelect };
  }
  return { ...identity, href: item.href };
}

function relatedSessionStatusClassName(status: DisplayedSessionStatus): string {
  if (status === DISPLAYED_SESSION_STATUS.ACTIVE) {
    return "border-success/25 bg-success/10 text-success";
  }
  if (status === DISPLAYED_SESSION_STATUS.ERROR) {
    return "border-destructive/25 bg-destructive/10 text-destructive";
  }
  return "border-border bg-muted text-muted-foreground";
}

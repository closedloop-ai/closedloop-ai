"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { InboxIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import type { MentionUser } from "../../../shared/lib/mentions";
import type { InboxCopy } from "../../lib/inbox-copy";
import type { InboxRowViewModel } from "../../lib/inbox-row-view-model";
import { InboxExpandedRow } from "./inbox-expanded-row";
import { InboxNotificationRow } from "./inbox-notification-row";
import { type InboxListStatus, inboxReadStatusBody } from "./inbox-read-status";

export type InboxListPaneProps = {
  status: InboxListStatus;
  rows: readonly InboxRowViewModel[];
  copy: InboxCopy;
  filtered: boolean;
  /** A scoped view cannot establish that the entire Inbox is clear. */
  emptyTitle?: string;
  selectedId: string | null;
  expandedIds?: ReadonlySet<string>;
  usersById?: ReadonlyMap<string, MentionUser>;
  onCollapseRow?: (row: InboxRowViewModel) => void;
  hasMore: boolean;
  fetchingMore: boolean;
  onFetchMore: () => void;
  onClearFilters: () => void;
  onSelect: (row: InboxRowViewModel) => void;
  onArchive: (row: InboxRowViewModel) => void;
  onResolve: (row: InboxRowViewModel) => void;
  onMarkUnread: (row: InboxRowViewModel) => void;
  onDelete?: (row: InboxRowViewModel) => void;
  onBookmark: (row: InboxRowViewModel) => void;
};

const FETCH_MORE_THRESHOLD_PX = 240;

export function InboxListPane(props: InboxListPaneProps) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.selectedId === null) {
      return;
    }
    scroller.current
      ?.querySelector(
        `[data-notification-id="${CSS.escape(props.selectedId)}"]`
      )
      ?.scrollIntoView?.({ block: "nearest" });
  }, [props.selectedId]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className="min-h-0 flex-1 overflow-auto"
        data-testid="inbox-list-scroll"
        onScroll={(event) => {
          const el = event.currentTarget;
          if (
            props.hasMore &&
            !props.fetchingMore &&
            el.scrollHeight - el.scrollTop - el.clientHeight <
              FETCH_MORE_THRESHOLD_PX
          ) {
            props.onFetchMore();
          }
        }}
        ref={scroller}
      >
        {listBody(props)}
      </div>
    </div>
  );
}

function listBody(props: InboxListPaneProps): ReactNode {
  const readStatus = inboxReadStatusBody(props.status, props.copy);
  if (readStatus) {
    return readStatus;
  }
  if (props.rows.length === 0) {
    return emptyBody(props);
  }
  return <Rows {...props} />;
}

function Rows(props: InboxListPaneProps) {
  return props.rows.map((row) => {
    const rowProps = {
      copy: props.copy,
      onArchive: props.onArchive,
      onCollapse: props.onCollapseRow,
      onBookmark: props.onBookmark,
      onMarkUnread: props.onMarkUnread,
      onResolve: props.onResolve,
      onDelete: props.onDelete,
      onSelect: props.onSelect,
      row,
      selected: row.id === props.selectedId,
    };
    if (props.expandedIds?.has(row.id) && row.threadId && props.usersById) {
      return (
        <InboxExpandedRow
          {...rowProps}
          key={row.id}
          threadId={row.threadId}
          usersById={props.usersById}
        />
      );
    }
    return <InboxNotificationRow key={row.id} {...rowProps} />;
  });
}

function emptyBody({
  copy,
  filtered,
  emptyTitle,
  onClearFilters,
}: InboxListPaneProps): ReactNode {
  if (!filtered) {
    return (
      <EmptyState
        description={emptyTitle ? undefined : copy.states.emptyDescription}
        icon={InboxIcon}
        title={emptyTitle ?? copy.states.emptyTitle}
      />
    );
  }
  return (
    <EmptyState
      action={
        <Button onClick={onClearFilters} size="sm" variant="outline">
          {copy.states.clearFilters}
        </Button>
      }
      description={copy.states.emptyFilterDescription}
      icon={InboxIcon}
      title={copy.states.emptyFilterResult}
    />
  );
}

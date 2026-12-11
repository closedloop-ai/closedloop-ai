"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import { cn } from "@repo/design-system/lib/utils";
import { CheckCheckIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { InboxCopy } from "../../lib/inbox-copy";
import {
  INBOX_QUICK_FILTERS,
  InboxQuickFilter,
  isInboxQuickFilter,
} from "../../lib/inbox-quick-filters";
import { InboxListPane, type InboxListPaneProps } from "./inbox-list-pane";

const ALL_VALUE = "all";

export type InboxV2SurfaceProps = {
  copy: InboxCopy;
  quickFilters: readonly InboxQuickFilter[];
  onQuickFiltersChange: (next: InboxQuickFilter[]) => void;
  preferencesOpen: boolean;
  onPreferencesOpenChange: (open: boolean) => void;
  inbox: InboxListPaneProps;
  toolbar: ReactNode;
  sideView: ReactNode;
  detailOpen: boolean;
  preferences: { label: string; panel: ReactNode } | null;
  markAllAsRead: { disabled: boolean; onMarkAllAsRead: () => void };
};

export function InboxV2Surface(props: InboxV2SurfaceProps) {
  const { copy } = props;
  const labels: Record<InboxQuickFilter, string> = {
    [InboxQuickFilter.DirectMentions]: copy.filters.directMentions,
    [InboxQuickFilter.Bookmarked]: copy.filters.bookmarked,
    [InboxQuickFilter.Archived]: copy.filters.archived,
  };
  const narrowDetail = props.detailOpen && props.sideView !== null;
  const listShown = !props.preferencesOpen;
  const pressed =
    props.quickFilters.length === 0 ? [ALL_VALUE] : [...props.quickFilters];
  const displayed = listShown ? pressed : [];
  const change = (next: string[]) => {
    if (props.preferencesOpen) {
      props.onPreferencesOpenChange(false);
    }
    const toggledValue = [...next, ...displayed].find(
      (value) => next.includes(value) !== displayed.includes(value)
    );
    if (toggledValue === undefined) {
      return;
    }
    const after = pressed.includes(toggledValue)
      ? pressed.filter((value) => value !== toggledValue)
      : [...pressed, toggledValue];
    const choseAll = toggledValue === ALL_VALUE && !pressed.includes(ALL_VALUE);
    props.onQuickFiltersChange(
      choseAll ? [] : after.filter(isInboxQuickFilter)
    );
  };
  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col gap-0"
      data-testid={INBOX_V2_SURFACE_TEST_ID}
    >
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5">
        <ToggleGroup
          aria-label={copy.tabs.inbox}
          onValueChange={change}
          size="sm"
          type="multiple"
          value={displayed}
          variant="outline"
        >
          <ToggleGroupItem value={ALL_VALUE}>{copy.tabs.all}</ToggleGroupItem>
          {INBOX_QUICK_FILTERS.map((value) => (
            <ToggleGroupItem key={value} value={value}>
              {labels[value]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {props.preferences ? (
          <Button
            aria-pressed={props.preferencesOpen}
            onClick={() =>
              props.onPreferencesOpenChange(!props.preferencesOpen)
            }
            size="sm"
            variant={props.preferencesOpen ? "secondary" : "ghost"}
          >
            {props.preferences.label}
          </Button>
        ) : null}
        <span className="flex min-w-0 items-center gap-2">{props.toolbar}</span>
        {listShown ? (
          <Button
            disabled={props.markAllAsRead.disabled}
            onClick={props.markAllAsRead.onMarkAllAsRead}
            size="sm"
            variant="ghost"
          >
            <CheckCheckIcon />
            {copy.actions.markAllAsRead}
          </Button>
        ) : null}
      </div>
      {listShown ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div
            className={cn(
              "flex min-h-0 w-full shrink-0 flex-col border-r lg:w-[560px]",
              narrowDetail && "hidden lg:flex"
            )}
          >
            <InboxListPane
              {...props.inbox}
              emptyTitle={scopedEmptyTitle(props.quickFilters, copy)}
            />
          </div>
          <div
            className={cn(
              "min-h-0 min-w-0 flex-1 overflow-hidden",
              narrowDetail ? "flex" : "hidden lg:flex"
            )}
          >
            {props.sideView}
          </div>
        </div>
      ) : null}
      {props.preferences && props.preferencesOpen ? (
        <div className="min-h-0 flex-1 overflow-auto">
          {props.preferences.panel}
        </div>
      ) : null}
    </div>
  );
}

function scopedEmptyTitle(
  quickFilters: readonly InboxQuickFilter[],
  copy: InboxCopy
): string | undefined {
  if (quickFilters.length > 1) {
    return copy.states.emptyFilterResult;
  }
  const filter = quickFilters[0];
  const titles: Record<InboxQuickFilter, string> = {
    [InboxQuickFilter.Bookmarked]: copy.states.emptyBookmarked,
    [InboxQuickFilter.DirectMentions]: copy.states.emptyMentions,
    [InboxQuickFilter.Archived]: copy.states.emptyArchived,
  };
  return filter === undefined ? undefined : titles[filter];
}

/** The surface root, for tests and stories that find it on the page. */
export const INBOX_V2_SURFACE_TEST_ID = "inbox-v2-surface";

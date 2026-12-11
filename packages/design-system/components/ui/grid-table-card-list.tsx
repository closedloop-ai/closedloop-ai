"use client";

import { SESSION_REPLAY_BLOCK_PROPS } from "@closedloop-ai/design-system/lib/vocabulary/session-replay-block";
import type { ReactNode } from "react";
import type { GridTableGroup } from "./grid-table";
import { GroupSectionHeader } from "./group-section-header";
import { ReplayBlockedGroup } from "./replay-blocked-group";

export function GridTableCardList<T>({
  collapsedGroups,
  groupIcon,
  groups,
  items,
  renderCardItem,
  showGroupCount,
  toggleGroup,
}: {
  collapsedGroups: ReadonlySet<string>;
  groupIcon?: ReactNode;
  groups?: GridTableGroup<T>[];
  items: T[];
  renderCardItem: (item: T) => ReactNode;
  showGroupCount: boolean;
  toggleGroup: (key: string) => void;
}) {
  return (
    <div
      className="flex flex-col gap-3 p-3"
      {...(groups ? {} : SESSION_REPLAY_BLOCK_PROPS)}
    >
      {groups
        ? groups.map((group) => {
            const isOpen = !collapsedGroups.has(group.key);
            return (
              <div className="flex flex-col gap-3" key={group.key}>
                <GroupSectionHeader
                  count={showGroupCount ? group.items.length : undefined}
                  icon={group.icon ?? groupIcon}
                  isOpen={isOpen}
                  label={group.label}
                  onToggle={() => toggleGroup(group.key)}
                />
                {isOpen ? (
                  <ReplayBlockedGroup className="flex flex-col gap-3">
                    {group.items.map(renderCardItem)}
                  </ReplayBlockedGroup>
                ) : null}
              </div>
            );
          })
        : items.map(renderCardItem)}
    </div>
  );
}

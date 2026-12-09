"use client";

import type { BasicUser } from "@repo/api/src/types/user";
import { AssigneeAvatarName } from "@repo/app/shared/components/assignee-avatar";
import {
  getUserDisplayName,
  UNASSIGNED_ASSIGNEE_LABEL,
} from "@repo/app/shared/lib/user-utils";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import {
  USER_SELECT_LOADING_LABEL,
  type User,
  UserSelectPopover,
} from "@repo/design-system/components/ui/user-select-popover";
import { cn } from "@repo/design-system/lib/utils";

export function ArtifactOwnerEditor({
  owner,
  users,
  onSelect,
  triggerClassName,
  clearable = true,
  loading = false,
}: {
  owner: BasicUser | null;
  users?: User[];
  onSelect?: (user: User | null) => void;
  triggerClassName?: string;
  clearable?: boolean;
  loading?: boolean;
}) {
  let label: string = UNASSIGNED_ASSIGNEE_LABEL;
  if (owner) {
    label = getUserDisplayName(owner);
  } else if (loading) {
    label = USER_SELECT_LOADING_LABEL;
  }
  const content = <AssigneeAvatarName assignee={owner} label={label} />;
  if (!(onSelect && users)) {
    return content;
  }
  return (
    <UserSelectPopover
      clearable={clearable}
      isLoading={loading}
      onSelect={onSelect}
      trigger={
        <button
          aria-label={`Owner: ${label}`}
          className={
            triggerClassName ??
            cn(
              "flex min-w-0 items-center rounded-sm text-left hover:bg-muted",
              CHIP_FOCUS_RING_CLASS
            )
          }
          type="button"
        >
          {content}
        </button>
      }
      users={users}
      value={
        owner
          ? {
              id: owner.id,
              name: label,
              avatarUrl: owner.avatarUrl ?? undefined,
            }
          : null
      }
    />
  );
}

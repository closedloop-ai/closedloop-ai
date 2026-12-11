"use client";

import {
  WORKSPACE_MENU_TRIGGER_LABEL,
  type WorkspaceMenuProjection,
  WorkspaceMenuProjectionStatus,
} from "@repo/api/src/types/workspace-menu";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@repo/design-system/components/ui/avatar";
import {
  SidebarMenuButton,
  useSidebar,
} from "@repo/design-system/components/ui/sidebar";
import { ChevronDownIcon } from "lucide-react";
import { type ComponentProps, useId } from "react";

const TRIGGER_CLASSNAME =
  "h-10 rounded-lg px-2 data-[state=open]:bg-sidebar-accent";

const NON_READY_TRIGGER_WORD: Record<
  Exclude<
    WorkspaceMenuProjectionStatus,
    typeof WorkspaceMenuProjectionStatus.Ready
  >,
  string
> = {
  [WorkspaceMenuProjectionStatus.Guest]: "Guest",
  [WorkspaceMenuProjectionStatus.Pending]: "Loading",
  [WorkspaceMenuProjectionStatus.Error]: "Account unavailable",
};

function triggerWord(projection: WorkspaceMenuProjection): string {
  if (projection.status === WorkspaceMenuProjectionStatus.Ready) {
    return projection.activeWorkspace.name;
  }
  return NON_READY_TRIGGER_WORD[projection.status];
}

export function WorkspaceMenuTrigger({
  projection,
  ...triggerProps
}: ComponentProps<typeof SidebarMenuButton> & {
  projection: WorkspaceMenuProjection;
}) {
  const { open: sidebarOpen } = useSidebar();
  const word = triggerWord(projection);
  const wordId = useId();
  const imageUrl =
    projection.status === WorkspaceMenuProjectionStatus.Ready
      ? projection.activeWorkspace.imageUrl
      : null;

  return (
    <SidebarMenuButton
      {...triggerProps}
      aria-describedby={[triggerProps["aria-describedby"], wordId]
        .filter(Boolean)
        .join(" ")}
      aria-label={WORKSPACE_MENU_TRIGGER_LABEL}
      className={TRIGGER_CLASSNAME}
      tooltip={sidebarOpen ? undefined : word}
    >
      <Avatar className="size-7 shrink-0 rounded-md">
        <AvatarImage alt="" src={imageUrl ?? undefined} />
        <AvatarFallback className="rounded-md text-xs">
          {word.charAt(0).toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <div className="grid flex-1 text-left text-sm leading-tight">
        <span className="truncate font-medium" id={wordId}>
          {word}
        </span>
      </div>
      <ChevronDownIcon
        aria-hidden="true"
        className="ml-auto size-4 opacity-60"
      />
    </SidebarMenuButton>
  );
}

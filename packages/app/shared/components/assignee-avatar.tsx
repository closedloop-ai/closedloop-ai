"use client";

import type { BasicUser } from "@repo/api/src/types/user";
import {
  getUserDisplayName,
  getUserInitials,
  UNASSIGNED_ASSIGNEE_LABEL,
} from "@repo/app/shared/lib/user-utils";
import {
  Avatar,
  AvatarFallback,
} from "@repo/design-system/components/ui/avatar";
import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { User2Icon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";

type AssigneeAvatarProps = {
  assignee?: BasicUser | null;
  className?: string;

  decorative?: boolean;

  disableLink?: boolean;

  disableTooltip?: boolean;
};

export function AssigneeAvatar({
  assignee,
  className,
  decorative,
  disableLink,
  disableTooltip,
}: Readonly<AssigneeAvatarProps>) {
  if (!assignee) {
    return (
      <UnassignedAvatar
        className={className}
        decorative={decorative}
        disableTooltip={disableTooltip}
      />
    );
  }

  const tooltipOnLink = !(disableLink || disableTooltip);

  const avatar = (
    <AssigneePersonAvatar
      assignee={assignee}
      className={className}
      decorative={decorative}
      nameTooltip={!(disableTooltip || tooltipOnLink)}
    />
  );

  if (disableLink) {
    return avatar;
  }

  return (
    <LinkedAssigneeAvatar assignee={assignee} tooltip={tooltipOnLink}>
      {avatar}
    </LinkedAssigneeAvatar>
  );
}

function AssigneePersonAvatar({
  assignee,
  className,
  decorative,
  nameTooltip,
}: Readonly<{
  assignee: BasicUser;
  className?: string;
  decorative?: boolean;
  nameTooltip: boolean;
}>) {
  const initials = getUserInitials(assignee.firstName, assignee.lastName);
  const displayName = getUserDisplayName(assignee);
  return (
    <PersonAvatar
      {...(decorative
        ? { decorative: true as const }
        : { ariaLabel: displayName, role: "img" as const })}
      avatarUrl={assignee.avatarUrl}
      className={cn("size-6", className)}
      fallbackClassName="text-[10px]"
      imageAlt={displayName}
      initials={initials || "?"}
      key={assignee.id}
      name={displayName}
      nameTooltip={nameTooltip}
    />
  );
}

/**
 * The profile link. Its own component, so only a linked avatar reads the org
 * path: an unlinked one renders where no navigation port is mounted (ISS-14863).
 */
function LinkedAssigneeAvatar({
  assignee,
  children,
  tooltip,
}: Readonly<{ assignee: BasicUser; children: ReactNode; tooltip: boolean }>) {
  const buildOrgPath = useOrgPath();
  const linked = (
    <Link
      href={buildOrgPath(`/users/${assignee.id}`)}
      onClick={(e: MouseEvent) => {
        e.stopPropagation();
      }}
    >
      {children}
    </Link>
  );

  if (tooltip) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{linked}</TooltipTrigger>
        <TooltipContent>{getUserDisplayName(assignee)}</TooltipContent>
      </Tooltip>
    );
  }

  return linked;
}

function nameOrHide(
  decorative: boolean | undefined,
  name: string
): { "aria-hidden": true } | { "aria-label": string; role: "img" } {
  if (decorative) {
    return { "aria-hidden": true };
  }
  return { "aria-label": name, role: "img" };
}

export function UnassignedAvatar({
  className,
  decorative,
  disableTooltip,
  label = UNASSIGNED_ASSIGNEE_LABEL,
}: Readonly<{
  className?: string;
  decorative?: boolean;
  disableTooltip?: boolean;
  label?: string;
}>) {
  const avatar = (
    <Avatar
      className={cn("size-6", className)}
      key="unassigned"
      {...nameOrHide(decorative, label)}
    >
      <AvatarFallback className="text-[10px]">
        <User2Icon className="h-5 w-5 text-muted-foreground" />
      </AvatarFallback>
    </Avatar>
  );

  if (disableTooltip) {
    return avatar;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{avatar}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * An assignee as a list row reads: the avatar beside the name, or the
 * unassigned avatar beside "Unassigned". Read-only and unlinked, so it can sit
 * inside a row that is itself a link. `ArtifactOwnerEditor`'s trigger and the
 * linked-artifacts table's Assignee column (ISS-14863) draw it.
 */
export function AssigneeAvatarName({
  assignee,
  label,
  nameClassName,
}: Readonly<{
  assignee: BasicUser | null;
  /** Replaces the name or "Unassigned", e.g. while the assignee loads. */
  label?: string;
  /** Classes for the name, e.g. to hide it visually on a narrow row. */
  nameClassName?: string;
}>) {
  const name =
    label ??
    (assignee ? getUserDisplayName(assignee) : UNASSIGNED_ASSIGNEE_LABEL);
  return (
    <span className="flex min-w-0 items-center gap-2 text-sm">
      <AssigneeAvatar
        assignee={assignee}
        className="size-5"
        decorative
        disableLink
        disableTooltip={!assignee}
      />
      <span className={cn("truncate", nameClassName)}>{name}</span>
    </span>
  );
}

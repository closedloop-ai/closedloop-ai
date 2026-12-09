"use client";

import { ActivityFeedActorKind } from "@repo/api/src/types/artifact-activity-feed";
import { ActivityInlineSkeleton } from "@repo/app/documents/components/artifact-activity/activity-parts";
import { UserLink } from "@repo/app/shared/components/user-link";
import { getInitials } from "@repo/app/shared/lib/user-utils";
import { Badge } from "@repo/design-system/components/ui/badge";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";
import { cn } from "@repo/design-system/lib/utils";
import { Bot, Cog, User as UserIcon } from "lucide-react";
import type { ActivityActorDescription } from "./activity-formatting";

const ACTOR_FALLBACK_ICON = {
  [ActivityFeedActorKind.Agent]: Bot,
  [ActivityFeedActorKind.System]: Cog,
  [ActivityFeedActorKind.Human]: UserIcon,
} as const;

export function ActivityActorAvatar({
  actor,
  className,
}: Readonly<{
  actor: ActivityActorDescription;
  className?: string;
}>) {
  if (actor.pending) {
    return (
      <ActivityInlineSkeleton
        className={cn("size-6 shrink-0 rounded-full", className)}
      />
    );
  }
  const FallbackIcon = ACTOR_FALLBACK_ICON[actor.kind];
  const person = actor.kind === ActivityFeedActorKind.Human ? actor.user : null;
  const initials = person && actor.name ? getInitials(actor.name) : "";
  return (
    <PersonAvatar
      avatarUrl={person?.avatarUrl}
      className={cn("size-6", className)}
      decorative
      fallback={initials || <FallbackIcon aria-hidden className="size-3" />}
      fallbackClassName="font-medium text-[10px]"
      name={actor.name ?? ""}
      nameTooltip={actor.kind === ActivityFeedActorKind.Human}
    />
  );
}

export function ActivityActorName({
  actor,
  className,
}: Readonly<{ actor: ActivityActorDescription; className?: string }>) {
  if (actor.pending || actor.name === null) {
    return <ActivityInlineSkeleton className={cn("h-4 w-24", className)} />;
  }
  return (
    <span
      className={cn(
        "min-w-0 truncate font-medium text-foreground text-sm",
        className
      )}
    >
      {actor.user ? (
        <UserLink
          className={cn(
            "rounded-sm text-foreground hover:underline",
            CHIP_FOCUS_RING_CLASS
          )}
          userId={actor.user.id}
        >
          {actor.name}
        </UserLink>
      ) : (
        actor.name
      )}
    </span>
  );
}

export function ActivityApiBadge() {
  return (
    <Badge className="shrink-0" variant="muted">
      API
    </Badge>
  );
}

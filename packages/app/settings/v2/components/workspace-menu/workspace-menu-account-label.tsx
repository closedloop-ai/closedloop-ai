"use client";

import type { WorkspaceMenuActor } from "@repo/api/src/types/workspace-menu";
import { DropdownMenuLabel } from "@repo/design-system/components/ui/dropdown-menu";
import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";

export function WorkspaceMenuAccountLabel({
  actor,
}: {
  actor: WorkspaceMenuActor;
}) {
  const word = actor.email ?? actor.name ?? "Signed in";

  return (
    <DropdownMenuLabel className="flex items-center gap-2 font-normal text-muted-foreground">
      <PersonAvatar
        avatarUrl={actor.imageUrl}
        className="size-6 shrink-0 rounded-md"
        fallbackClassName="rounded-md text-[10px]"
        initials={word.charAt(0).toUpperCase()}
        name={word}
      />
      <span className="truncate">{word}</span>
    </DropdownMenuLabel>
  );
}

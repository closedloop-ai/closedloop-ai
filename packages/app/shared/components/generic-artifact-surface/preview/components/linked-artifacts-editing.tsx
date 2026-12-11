"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { EllipsisIcon, Unlink2Icon } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";

export type LinkedArtifactsEditing = {
  addControl: ReactNode;
  /** Removes every one of a row's links (one far artifact, ISS-14863). */
  onRemove: (linkIds: readonly string[]) => void;

  pendingLinkIds: ReadonlySet<string>;
};

export const LinkedArtifactsEditingContext =
  createContext<LinkedArtifactsEditing | null>(null);

export function useLinkedArtifactsEditing(): LinkedArtifactsEditing | null {
  return useContext(LinkedArtifactsEditingContext);
}

/** A row's actions: Unlink, for the links a person may remove. */
export function LinkedArtifactRowMenu({
  describedBy,
  disabled = false,
  linkIds,
  onRemove,
}: Readonly<{
  describedBy?: string;
  disabled?: boolean;
  linkIds: readonly string[];
  onRemove: (linkIds: readonly string[]) => void;
}>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-describedby={describedBy}
          aria-label="More actions"
          className="text-muted-foreground"
          size="icon-sm"
          variant="ghost"
        >
          <EllipsisIcon className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          disabled={disabled}
          onSelect={() => onRemove(linkIds)}
        >
          <Unlink2Icon className="h-4 w-4" />
          Unlink
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

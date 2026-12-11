"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { TABLE_BULK_ACTION_BUTTON_CLASS_NAME } from "@repo/design-system/components/ui/table-bulk-action-bar";
import {
  type TableBulkActionDescriptor,
  type TableBulkActionOption,
  TableBulkActionUndo,
} from "@repo/design-system/components/ui/table-bulk-actions";
import type { TablePerson } from "@repo/design-system/components/ui/table-cell-primitives";
import { StarIcon, UserRoundIcon } from "lucide-react";
import { selectionSentence } from "./bulk-action-bar";

export function demoArtifactBulkActions({
  count,
  onAssignOwner,
  onFavorite,
  people,
}: {
  count: number;
  onAssignOwner: (owner: TablePerson) => void;
  onFavorite: () => void;
  people: readonly TablePerson[];
}): readonly TableBulkActionDescriptor[] {
  const assignOwnerLabel = `Assign owner of ${selectionSentence(count)}`;
  const ownerOptions: readonly TableBulkActionOption[] = people.map(
    (person) => ({ id: person.name, label: person.name })
  );
  const applyOwner = (option: TableBulkActionOption): boolean => {
    const owner = people.find((person) => person.name === option.id);
    if (!owner) {
      return false;
    }
    onAssignOwner(owner);
    return true;
  };

  return [
    {
      icon: <StarIcon />,
      id: "demo-favorite",
      kind: "command",
      label: `Favorite ${selectionSentence(count)}`,
      onSelect: onFavorite,
      undo: TableBulkActionUndo.NotImplemented,
    },
    {
      emptyLabel: "No matches",
      icon: <UserRoundIcon />,
      id: "demo-assign-owner",
      kind: "picker",
      label: assignOwnerLabel,
      onSelect: (_rowIds, option) => applyOwner(option),
      options: ownerOptions,
      undo: TableBulkActionUndo.NotImplemented,
      railRender: () => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label={assignOwnerLabel}
              className={TABLE_BULK_ACTION_BUTTON_CLASS_NAME}
              size="icon"
              variant="ghost"
            >
              <UserRoundIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center">
            {ownerOptions.map((option) => (
              <DropdownMenuItem
                key={option.id}
                onSelect={() => applyOwner(option)}
              >
                {option.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];
}

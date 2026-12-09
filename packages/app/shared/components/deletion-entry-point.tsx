"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { Trash2Icon } from "lucide-react";
import { useState } from "react";
import { DeleteConfirmationDialog } from "./delete-confirmation-dialog";
import type {
  DeletionEffects,
  DeletionScopeItem,
} from "./deletion-scope-review";

export type DeletionEntryPointProps = {
  triggerLabel: string;
  title: string;
  itemName: string;
  description?: string;
  items: readonly DeletionScopeItem[];
  initialSelectedIds?: readonly string[];
  scopeLabel: string;
  effectsLabel: string;
  effects: DeletionEffects;
  onConfirm: (scopeIds: string[]) => Promise<boolean>;
  isPending?: boolean;
  className?: string;
};

function requireScopeIds(scopeIds: string[] | undefined): string[] {
  if (scopeIds === undefined || scopeIds.length === 0) {
    throw new Error(
      "DeletionEntryPoint: the dialog confirmed without any ids in scope"
    );
  }
  return scopeIds;
}

export function DeletionEntryPoint({
  triggerLabel,
  title,
  itemName,
  description,
  items,
  initialSelectedIds,
  scopeLabel,
  effectsLabel,
  effects,
  onConfirm,
  isPending = false,
  className,
}: Readonly<DeletionEntryPointProps>) {
  const [open, setOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);

  const openReview = () => {
    setSelectedIds(initialSelectedIds ?? items.map((item) => item.id));
    setOpen(true);
  };

  return (
    <>
      <Button
        className={className}
        data-testid="deletion-entry-point"
        onClick={openReview}
        size="sm"
        variant="outline"
      >
        <Trash2Icon aria-hidden="true" />
        {triggerLabel}
      </Button>
      <DeleteConfirmationDialog
        description={description}
        isPending={isPending}
        itemName={itemName}
        onConfirm={(scopeIds) => onConfirm(requireScopeIds(scopeIds))}
        onOpenChange={setOpen}
        open={open}
        scopeReview={{
          effects,
          effectsLabel,
          items,
          onSelectedIdsChange: setSelectedIds,
          scopeLabel,
          selectedIds,
        }}
        title={title}
      />
    </>
  );
}

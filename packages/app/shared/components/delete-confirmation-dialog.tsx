"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { useResponsiveModal } from "@repo/design-system/hooks/use-responsive-modal";
import { cn } from "@repo/design-system/lib/utils";
import {
  DeletionScopeReview,
  type DeletionScopeReviewProps,
} from "./deletion-scope-review";

type DeleteConfirmationDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  itemName: string;
  onConfirm: (scopeIds?: string[]) => Promise<boolean>;
  isPending?: boolean;
  description?: string;
  scopeReview?: DeletionScopeReviewProps;
};

function scopeIdsInItems({
  items,
  selectedIds,
}: Pick<DeletionScopeReviewProps, "items" | "selectedIds">): string[] {
  const selected = new Set(selectedIds);
  return items.filter((item) => selected.has(item.id)).map((item) => item.id);
}

export function DeleteConfirmationDialog({
  open,
  onOpenChange,
  title,
  itemName,
  onConfirm,
  isPending = false,
  description,
  scopeReview,
}: Readonly<DeleteConfirmationDialogProps>) {
  const { Root, Content, Header, Footer, Title, Description, isMobile } =
    useResponsiveModal();
  const scopeReviewClassName = cn(
    "min-h-0 overflow-y-auto",
    isMobile && "px-4"
  );
  const scopeLayout = scopeReview
    ? { content: "flex max-h-[90vh] flex-col", fixed: "shrink-0" }
    : undefined;
  const scopeIds = scopeReview ? scopeIdsInItems(scopeReview) : [];
  const scopeIsEmpty = scopeReview !== undefined && scopeIds.length === 0;

  const handleDelete = async () => {
    try {
      const success = await (scopeReview ? onConfirm(scopeIds) : onConfirm());
      if (success) {
        onOpenChange(false);
      }
    } catch {}
  };

  return (
    <Root onOpenChange={onOpenChange} open={open}>
      <Content
        className={scopeLayout?.content}
        data-preserve-artifact-selection=""
      >
        <Header className={scopeLayout?.fixed}>
          <Title>Delete {title}</Title>
          <Description>
            {description ??
              `Are you sure you want to delete "${itemName}"? This action cannot be undone.`}
          </Description>
        </Header>
        {scopeReview ? (
          <DeletionScopeReview
            {...scopeReview}
            className={scopeReviewClassName}
            disabled={isPending}
          />
        ) : null}
        <Footer className={scopeLayout?.fixed}>
          <Button onClick={() => onOpenChange(false)} variant="outline">
            Cancel
          </Button>
          <Button
            disabled={isPending || scopeIsEmpty}
            onClick={handleDelete}
            variant="destructive"
          >
            {isPending ? "Deleting..." : "Delete"}
          </Button>
        </Footer>
      </Content>
    </Root>
  );
}

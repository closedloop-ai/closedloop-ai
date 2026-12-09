"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { useResponsiveModal } from "@repo/design-system/hooks/use-responsive-modal";
import { Loader2Icon } from "lucide-react";
import type { ReactNode } from "react";

type ConfirmationDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  titleId?: string;
  description: string;
  details?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => Promise<void> | void;
  confirmDisabled?: boolean;
  isPending?: boolean;
  variant?: "default" | "destructive";
};

export function ConfirmationDialog({
  open,
  onOpenChange,
  title,
  titleId,
  description,
  details,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  onConfirm,
  confirmDisabled = false,
  isPending = false,
  variant = "default",
}: Readonly<ConfirmationDialogProps>) {
  const { Root, Content, Header, Footer, Title, Description } =
    useResponsiveModal();

  const handleConfirm = async () => {
    try {
      await onConfirm();
      onOpenChange(false);
    } catch {}
  };

  return (
    <Root onOpenChange={onOpenChange} open={open}>
      <Content>
        <Header>
          <Title>{titleId ? <span id={titleId}>{title}</span> : title}</Title>
          {details}
          <Description>{description}</Description>
        </Header>
        <Footer>
          <Button
            disabled={isPending}
            onClick={() => onOpenChange(false)}
            variant="outline"
          >
            {cancelLabel}
          </Button>
          <Button
            disabled={isPending || confirmDisabled}
            onClick={handleConfirm}
            variant={variant}
          >
            {isPending ? (
              <>
                <Loader2Icon className="h-4 w-4 animate-spin" />
                {confirmLabel}...
              </>
            ) : (
              confirmLabel
            )}
          </Button>
        </Footer>
      </Content>
    </Root>
  );
}

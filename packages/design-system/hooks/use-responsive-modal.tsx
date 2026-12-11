"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@closedloop-ai/design-system/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@closedloop-ai/design-system/components/ui/sheet";
import { useMediaQuery } from "@closedloop-ai/design-system/hooks/use-media-query";
import type { ComponentProps, ComponentType } from "react";

export type ResponsiveModalParts = {
  Root: ComponentType<ComponentProps<typeof Dialog>>;
  Content: ComponentType<Omit<ComponentProps<typeof DialogContent>, "side">>;
  Header: ComponentType<ComponentProps<typeof DialogHeader>>;
  Footer: ComponentType<ComponentProps<typeof DialogFooter>>;
  Title: ComponentType<ComponentProps<typeof DialogTitle>>;
  Description: ComponentType<ComponentProps<typeof DialogDescription>>;
};

const DIALOG_PARTS: ResponsiveModalParts = {
  Root: Dialog,
  Content: DialogContent,
  Header: DialogHeader,
  Footer: DialogFooter,
  Title: DialogTitle,
  Description: DialogDescription,
};

function ResponsiveSheetContent({
  className,
  ...props
}: Omit<ComponentProps<typeof SheetContent>, "side">) {
  return (
    <SheetContent
      className={["max-h-[90vh] rounded-t-lg", className]
        .filter(Boolean)
        .join(" ")}
      side="bottom"
      {...props}
    />
  );
}

const SHEET_PARTS: ResponsiveModalParts = {
  Root: Sheet,
  Content: ResponsiveSheetContent,
  Header: SheetHeader,
  Footer: SheetFooter,
  Title: SheetTitle,
  Description: SheetDescription,
};

export function useResponsiveModal(): ResponsiveModalParts & {
  isMobile: boolean;
} {
  const isMobile = useMediaQuery("(max-width: 639px)");
  const parts = isMobile ? SHEET_PARTS : DIALOG_PARTS;
  return { ...parts, isMobile };
}

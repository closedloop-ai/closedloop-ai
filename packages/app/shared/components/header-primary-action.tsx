"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { PlusIcon } from "lucide-react";

export function HeaderPrimaryAction({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <Button onClick={onClick} size="sm" type="button">
      <PlusIcon aria-hidden />
      {label}
    </Button>
  );
}

export const HEADER_ICON_ACTION_PROPS = {
  size: "icon-sm",
  variant: "ghost",
} as const;

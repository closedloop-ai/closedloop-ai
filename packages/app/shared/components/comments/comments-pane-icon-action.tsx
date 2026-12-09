"use client";

import { Button } from "@repo/design-system/components/ui/button";
import type { ComponentProps, MouseEvent, ReactNode } from "react";

export function IconAction({
  children,
  disabled = false,
  label,
  onClick,
  ...props
}: Readonly<
  Omit<ComponentProps<typeof Button>, "children" | "onClick"> & {
    children: ReactNode;
    disabled?: boolean;
    label: string;
    onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  }
>) {
  return (
    <Button
      size="icon-sm"
      type="button"
      variant="ghost"
      {...props}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick?.(event);
      }}
      title={label}
    >
      {children}
    </Button>
  );
}

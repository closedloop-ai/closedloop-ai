import { cn } from "@closedloop-ai/design-system/lib/utils";
import type { ReactNode } from "react";
import type { BadgeProps } from "./badge";


export type ToneLabelVariant = NonNullable<BadgeProps["variant"]>;

const TONE_TEXT_CLASS: Record<ToneLabelVariant, string> = {
  default: "text-foreground",
  secondary: "text-foreground",
  destructive: "text-destructive",
  error: "text-destructive",
  success: "text-success-foreground",
  warning: "text-warning-foreground",
  info: "text-info-foreground",
  accent: "text-primary",
  ai: "text-ai-foreground",
  muted: "text-muted-foreground",
  neutral: "text-foreground",
  outline: "text-foreground",
};

export function ToneLabel({
  variant,
  className,
  children,
  title,
}: {
  variant?: BadgeProps["variant"];
  className?: string;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span
      className={cn(
        "truncate font-medium text-xs",
        toneTextClass(variant),
        className
      )}
      title={title}
    >
      {children}
    </span>
  );
}

export function toneTextClass(variant?: BadgeProps["variant"]): string {
  return TONE_TEXT_CLASS[variant ?? "default"];
}

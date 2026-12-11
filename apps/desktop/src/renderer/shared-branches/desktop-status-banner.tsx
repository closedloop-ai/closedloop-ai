import { cn } from "@closedloop-ai/design-system/lib/utils";
import type { ReactNode } from "react";

export type DesktopStatusBannerTone = "success" | "warning" | "error";

export type DesktopStatusBannerVariant = "list" | "detail";

const TONE_CLASS_NAME: Record<DesktopStatusBannerTone, string> = {
  success: "text-success-foreground bg-success/12 border-success/30",
  warning: "text-warning-foreground bg-warning/12 border-warning/30",
  error: "text-destructive bg-destructive/12 border-destructive/30",
};

const VARIANT_CLASS_NAME: Record<DesktopStatusBannerVariant, string> = {
  list: "rounded-md border px-3 py-2 text-xs",
  detail: "border-b px-4 py-2 text-xs",
};

export function DesktopStatusBanner({
  tone,
  variant,
  children,
}: {
  tone: DesktopStatusBannerTone;
  variant: DesktopStatusBannerVariant;
  children: ReactNode;
}) {
  return (
    <div className={cn(VARIANT_CLASS_NAME[variant], TONE_CLASS_NAME[tone])}>
      {children}
    </div>
  );
}

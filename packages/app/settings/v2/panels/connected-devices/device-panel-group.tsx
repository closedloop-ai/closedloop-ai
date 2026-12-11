"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { useId } from "react";

export function DevicePanelGroup({
  title,
  description,
  children,
  ref,
}: Readonly<{
  title: string;
  description: string;
  children: ReactNode;
  ref?: Ref<HTMLElement>;
}>) {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} ref={ref}>
      <div className="mb-3">
        <h3 className="font-medium text-sm" id={headingId}>
          {title}
        </h3>
        <p className="text-muted-foreground text-xs">{description}</p>
      </div>
      {children}
    </section>
  );
}

export function DevicePanelInlineEmptyState({
  icon: Icon,
  title,
  description,
}: Readonly<{ icon: LucideIcon; title: string; description: string }>) {
  return (
    <div
      className="flex items-start gap-3 rounded-lg border border-dashed p-3"
      data-settings-panel-data-state="empty"
    >
      <Icon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
      />
      <div className="min-w-0">
        <p className="font-medium text-sm">{title}</p>
        <p className="mt-1 text-muted-foreground text-xs leading-relaxed">
          {description}
        </p>
      </div>
    </div>
  );
}

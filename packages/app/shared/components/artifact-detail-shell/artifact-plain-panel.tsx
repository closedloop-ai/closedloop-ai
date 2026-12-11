"use client";

import type { ReactNode } from "react";

export const ARTIFACT_TAB_BODY_WIDTH_CLASS = "max-w-[1200px]";

export const ACTIVITY_TIMELINE_TITLE = "Activity timeline";

export const ARTIFACT_TAB_BODY_PADDING_CLASS = "px-5 pt-3 pb-6";

export function ArtifactPlainPanel({
  children,
  label,
}: Readonly<{
  children: ReactNode;
  label: string;
}>) {
  return (
    <section
      aria-label={label}
      className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto"
    >
      <div
        className={`w-full ${ARTIFACT_TAB_BODY_WIDTH_CLASS} ${ARTIFACT_TAB_BODY_PADDING_CLASS}`}
      >
        {children}
      </div>
    </section>
  );
}

export function ArtifactTabSection({
  children,
  title,
}: Readonly<{ children: ReactNode; title: string }>) {
  return (
    <div>
      <div className="flex items-baseline gap-2 py-1">
        <h2 className="font-semibold text-sm">{title}</h2>
      </div>
      <div className="mt-1">{children}</div>
    </div>
  );
}

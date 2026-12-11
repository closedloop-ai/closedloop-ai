"use client";

import type { ReactNode } from "react";
import { useId } from "react";

export type SettingsPanelSectionProps = {
  title: string;
  description: string;
  children: ReactNode;
};

export function SettingsPanelSection({
  title,
  description,
  children,
}: Readonly<SettingsPanelSectionProps>) {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <div className="mb-4">
        <h2 className="font-semibold text-lg tracking-tight" id={headingId}>
          {title}
        </h2>
        <p className="mt-1 text-muted-foreground text-sm">{description}</p>
      </div>
      {children}
    </section>
  );
}

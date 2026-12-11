"use client";

import { Section } from "@repo/design-system/components/ui/layout/section";
import { MetadataSection } from "@repo/design-system/components/ui/metadata-panel";
import { InfoHint } from "@repo/design-system/components/ui/primitives/info-hint";
import type { ComponentProps } from "react";

export function ReportSection({
  title,
  description,
  actions,
  descriptionVisible = false,
  ...props
}: ComponentProps<typeof Section> & { descriptionVisible?: boolean }) {
  return (
    <Section
      {...props}
      actions={
        <MetadataSection layout="horizontal">
          {description && !descriptionVisible ? (
            <InfoHint
              contentClassName="w-80 text-sm leading-relaxed"
              label={`About ${title}`}
            >
              {description}
            </InfoHint>
          ) : null}
          {actions}
        </MetadataSection>
      }
      description={descriptionVisible ? description : undefined}
      title={title}
    />
  );
}

"use client";

import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import type { ArtifactStatusRowProps } from "@repo/app/shared/lib/artifact-status-view-contract";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { Badge } from "@repo/design-system/components/ui/badge";
import { StatusAppearanceIcon } from "@repo/design-system/components/ui/status-icon-primitives";
import {
  ToneLabel,
  toneTextClass,
} from "@repo/design-system/components/ui/tone-label";
import { cn } from "@repo/design-system/lib/utils";
import { useContext } from "react";
import { ArtifactStatusCellTruncation } from "./artifact-status-cell-truncation";
import type { ArtifactStatusPresentation } from "./artifact-status-presentation";
import { useArtifactStatusPresentation } from "./artifact-status-presentation";

export function ArtifactStatusMark({ variant, view }: ArtifactStatusRowProps) {
  return (
    <ArtifactStatusPresentationMark
      presentation={useArtifactStatusPresentation(view)}
      variant={variant}
      vocabulary={view.vocabulary}
    />
  );
}

export function ArtifactStatusPresentationMark({
  presentation,
  variant,
  vocabulary,
}: ArtifactStatusMarkProps &
  Readonly<{
    variant: ArtifactStatusRowProps["variant"];
    vocabulary: ArtifactStatusVocabulary;
  }>) {
  switch (variant) {
    case ArtifactStatusVariant.Display:
      return <DisplayMark presentation={presentation} />;
    case ArtifactStatusVariant.Icon:
      return <IconMark presentation={presentation} />;
    case ArtifactStatusVariant.Badge:
      return <BadgeMark presentation={presentation} vocabulary={vocabulary} />;
    case ArtifactStatusVariant.CompactCell:
      return <CompactCellMark presentation={presentation} />;
    case ArtifactStatusVariant.DetailField:
      return <DetailFieldMark presentation={presentation} />;
    default: {
      const unhandled: never = variant;
      return unhandled;
    }
  }
}

type ArtifactStatusMarkProps = Readonly<{
  presentation: ArtifactStatusPresentation;
}>;

function DisplayMark({ presentation }: ArtifactStatusMarkProps) {
  const { description, mark } = presentation;
  const truncating = useContext(ArtifactStatusCellTruncation);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5",
        truncating && "min-w-0 max-w-full"
      )}
    >
      <StatusAppearanceIcon
        appearance={mark.appearance}
        aria-hidden="true"
        label={presentation.accessibleName}
        size={16}
      />
      <ArtifactStatusRowLabels
        presentation={presentation}
        title={description}
      />
    </span>
  );
}

function IconMark({ presentation }: ArtifactStatusMarkProps) {
  const { accessibleName, mark } = presentation;
  return (
    <StatusAppearanceIcon
      appearance={mark.appearance}
      label={accessibleName}
      size={16}
    />
  );
}

function BadgeMark({
  presentation,
  vocabulary,
}: ArtifactStatusMarkProps & { vocabulary: ArtifactStatusVocabulary }) {
  const { accessibleName, description, detailLabel, mark, rootLabel } =
    presentation;
  // ISS-14491 (2026-11-30 ruling): keep the new Session badge text color everywhere.
  const labelTone =
    vocabulary === ArtifactStatusVocabulary.Session
      ? toneTextClass(mark.tone)
      : undefined;
  return (
    <Badge
      aria-label={accessibleName}
      className={labelTone}
      title={description}
      variant={mark.tone}
    >
      {rootLabel}
      {detailLabel ? ` · ${detailLabel}` : null}
    </Badge>
  );
}

function CompactCellMark({ presentation }: ArtifactStatusMarkProps) {
  const { description, mark } = presentation;
  const truncating = useContext(ArtifactStatusCellTruncation);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap",
        truncating ? "min-w-0 max-w-full" : "shrink-0"
      )}
    >
      <StatusAppearanceIcon
        appearance={mark.appearance}
        aria-hidden="true"
        label={presentation.accessibleName}
        size={16}
      />
      <ArtifactStatusRowLabels
        presentation={presentation}
        title={description}
      />
    </span>
  );
}

function DetailFieldMark({ presentation }: ArtifactStatusMarkProps) {
  const { description, mark } = presentation;
  return (
    <span className="inline-flex items-center gap-2">
      <StatusAppearanceIcon
        appearance={mark.appearance}
        aria-hidden="true"
        label={presentation.accessibleName}
        size={20}
      />
      <ArtifactStatusRowLabels
        className="text-sm"
        presentation={presentation}
        title={description}
      />
    </span>
  );
}

function ArtifactStatusRowLabels({
  className,
  presentation,
  title,
}: ArtifactStatusMarkProps & Readonly<{ className?: string; title?: string }>) {
  const { detailLabel, mark, rootLabel } = presentation;
  const truncating = useContext(ArtifactStatusCellTruncation);
  const labelClassName = cn(truncating && "min-w-0", className);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap",
        truncating ? "min-w-0" : "shrink-0"
      )}
    >
      <ToneLabel className={labelClassName} title={title} variant={mark.tone}>
        {rootLabel}
      </ToneLabel>
      {detailLabel ? (
        <>
          <span aria-hidden="true" className="text-muted-foreground text-xs">
            ·
          </span>
          <ToneLabel className={labelClassName} variant={mark.tone}>
            {detailLabel}
          </ToneLabel>
        </>
      ) : null}
    </span>
  );
}

export function ArtifactStatusDisplayMark({
  presentation,
}: ArtifactStatusMarkProps) {
  return <DisplayMark presentation={presentation} />;
}

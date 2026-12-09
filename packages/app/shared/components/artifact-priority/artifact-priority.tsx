"use client";

import {
  ARTIFACT_PRIORITY_GEOMETRY,
  ARTIFACT_PRIORITY_VARIANT_SPEC,
  ArtifactPriorityShell,
  paintsArtifactPriorityAbsentLabel,
  showsArtifactPriorityLabel,
} from "@repo/app/shared/components/artifact-priority/artifact-priority-contract";
import type { ArtifactPriorityVariant } from "@repo/app/shared/lib/artifact-priority-ownership";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import { PriorityBadge } from "@repo/design-system/components/ui/priority-badge";
import { PriorityIcon } from "@repo/design-system/components/ui/priority-icon";
import {
  getTableCellPrimitiveStateAttributes,
  getTableCellPrimitiveStateClassName,
  getTableCellPrimitiveStateValue,
  type TableCellPrimitiveStateProps,
} from "@repo/design-system/components/ui/table-cell-primitives";
import {
  isPriorityValue,
  priorityLabel,
} from "@repo/design-system/lib/priority-order";
import { cn } from "@repo/design-system/lib/utils";
import type { ReactNode } from "react";

export function ArtifactPriority({
  className,
  disabled,
  editing,
  errorLabel,
  focusVisible,
  loadingLabel,
  mutationActivity,
  priority,
  selected,
  state,
  variant,
}: {
  className?: string;
  editing?: boolean;
  mutationActivity?: boolean;
  priority: string | null;
  variant: ArtifactPriorityVariant;
} & TableCellPrimitiveStateProps) {
  const spec = ARTIFACT_PRIORITY_VARIANT_SPEC[variant];
  const stateValue = getTableCellPrimitiveStateValue({
    disabled,
    errorLabel,
    focusVisible,
    loadingLabel,
    selected,
    state,
  });
  const geometry = ARTIFACT_PRIORITY_GEOMETRY[spec.shell];

  const busy = Boolean(mutationActivity);
  const overlaid = Boolean(editing);
  const wrap = (children: ReactNode) => (
    <span
      {...getTableCellPrimitiveStateAttributes({
        disabled,
        focusVisible,
        selected,
      })}
      aria-busy={busy ? true : undefined}
      className={cn(
        "inline-flex min-w-0 items-center",
        geometry.wrap,
        (overlaid || busy) && "opacity-70",
        getTableCellPrimitiveStateClassName({
          disabled,
          focusVisible,
          selected,
        }),
        className
      )}
      data-editing={overlaid ? true : undefined}
      data-slot="artifact-priority"
      data-variant={variant}
    >
      {children}
    </span>
  );

  if (stateValue) {
    return wrap(stateValue);
  }
  if (priority === null) {
    return wrap(<ArtifactPriorityAbsent variant={variant} />);
  }
  if (spec.shell === ArtifactPriorityShell.Badge && isPriorityValue(priority)) {
    return wrap(<PriorityBadge priority={priority} />);
  }
  const showsLabel = showsArtifactPriorityLabel(variant, priority);
  return wrap(
    <>
      {spec.glyph && (
        <span
          className={cn("flex shrink-0 items-center", geometry.glyphBox)}
          data-priority-glyph
        >
          <PriorityIcon aria-hidden priority={priority} />
        </span>
      )}
      {showsLabel ? (
        <span className={cn("truncate", geometry.text)}>
          {priorityLabel(priority)}
        </span>
      ) : (
        <span className="sr-only">{priorityLabel(priority)}</span>
      )}
    </>
  );
}

function ArtifactPriorityAbsent({
  variant,
}: {
  variant: ArtifactPriorityVariant;
}) {
  const { shell } = ARTIFACT_PRIORITY_VARIANT_SPEC[variant];
  if (shell === ArtifactPriorityShell.Badge) {
    return <span className="text-muted-foreground">{priorityLabel(null)}</span>;
  }
  const mark = (
    <GridEmptyValue className={ARTIFACT_PRIORITY_GEOMETRY[shell].text} />
  );
  if (!paintsArtifactPriorityAbsentLabel(variant)) {
    return mark;
  }
  return (
    <>
      <span aria-hidden="true">{mark}</span>
      <span className={cn("truncate", ARTIFACT_PRIORITY_GEOMETRY[shell].text)}>
        {priorityLabel(null)}
      </span>
    </>
  );
}

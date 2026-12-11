import { BranchProvenance } from "@repo/api/src/types/branch";
import { Chip } from "@repo/design-system/components/ui/chip";
import { BotIcon } from "lucide-react";
import type { ReactNode } from "react";

const PROVENANCE_LABELS = {
  [BranchProvenance.Agent]: "Agent",
  [BranchProvenance.Bot]: "Bot",
} as const;

export function ProvenanceChip({
  provenance,
  ariaLabelSuffix,
}: {
  provenance: BranchProvenance | null | undefined;
  ariaLabelSuffix?: string;
}): ReactNode {
  if (
    provenance !== BranchProvenance.Agent &&
    provenance !== BranchProvenance.Bot
  ) {
    return null;
  }
  const label = PROVENANCE_LABELS[provenance];
  return (
    <Chip
      aria-label={ariaLabelSuffix ? `${label} ${ariaLabelSuffix}` : undefined}
      className="gap-1"
      variant="muted"
    >
      <BotIcon aria-hidden className="size-3" />
      {label}
    </Chip>
  );
}

export function provenanceChipLabel(
  provenance: BranchProvenance | null | undefined
): string | null {
  if (
    provenance !== BranchProvenance.Agent &&
    provenance !== BranchProvenance.Bot
  ) {
    return null;
  }
  return PROVENANCE_LABELS[provenance];
}

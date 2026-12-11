import type { SessionProvenance } from "@repo/api/src/types/branch";
import type { ReactNode } from "react";
import { ProvenanceChip } from "../../../shared/components/provenance-chip";

export function SessionProvenanceChip({
  provenance,
}: {
  provenance: SessionProvenance | null | undefined;
}): ReactNode {
  return <ProvenanceChip ariaLabelSuffix="session" provenance={provenance} />;
}

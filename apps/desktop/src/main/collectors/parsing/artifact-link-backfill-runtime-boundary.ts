import { ARTIFACT_LINK_BACKFILL_STORE_OP } from "../../database/artifact-link-backfill-contract.js";
import {
  type BackfillResult,
  backfillChangedSessionProjection,
} from "./artifact-link-backfill.js";
import {
  type DbChangedWindow,
  notifyDbChanged,
} from "./backfill-runtime-window.js";

export type ArtifactLinkBackfillRuntimeBoundaryOptions = {
  invokeStoreOp: (name: string, args?: unknown[]) => Promise<unknown>;
  shouldContinue: () => boolean;
  getWindow: () => DbChangedWindow | null;
};

export async function runArtifactLinkBackfillRuntimeBoundary(
  options: ArtifactLinkBackfillRuntimeBoundaryOptions
): Promise<BackfillResult | null> {
  const backfillSummary = (await options.invokeStoreOp(
    ARTIFACT_LINK_BACKFILL_STORE_OP
  )) as BackfillResult;
  if (!options.shouldContinue()) {
    return null;
  }
  if (backfillChangedSessionProjection(backfillSummary)) {
    notifyDbChanged(options.getWindow());
  }
  return backfillSummary;
}

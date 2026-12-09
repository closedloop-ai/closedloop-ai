import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { DESKTOP_BOOT_IMPORT_DEGRADED_TERMINAL_FEATURE_FLAG_KEY } from "../../shared/feature-flags-labs-surfaces";
import type { IngestProgress } from "./use-ingest-progress";

export function isBootImportDegraded(ingest: IngestProgress): boolean {
  return ingest.timedOut === true || ingest.retriesExhausted === true;
}

export function useBootImportDegradedTerminalEnabled(): boolean {
  return useFeatureFlagEnabledOptional(
    DESKTOP_BOOT_IMPORT_DEGRADED_TERMINAL_FEATURE_FLAG_KEY
  );
}

export function isBootImportGiveUpVisible(
  ingest: IngestProgress | null,
  degradedTerminalEnabled: boolean
): boolean {
  if (ingest === null) {
    return false;
  }
  if (ingest.timedOut === true) {
    return true;
  }
  return degradedTerminalEnabled && ingest.retriesExhausted === true;
}

export function isBootImportSettled(ingest: IngestProgress | null): boolean {
  if (ingest === null) {
    return false;
  }
  return ingest.complete || isBootImportDegraded(ingest);
}

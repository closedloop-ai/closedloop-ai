import {
  type MaintenanceProgress,
  parseMaintenanceProgress,
} from "./parse-maintenance-progress";
import {
  readRuntimeStatus,
  useRuntimeStatusValue,
} from "./use-runtime-status-poll";

export type HarnessIngest = {
  harness: string;
  total: number;
  processed: number;
};
export type IngestProgress = {
  byHarness: HarnessIngest[];
  total: number;
  processed: number;
  preparing: boolean;
  drained?: boolean;
  importParked?: boolean;
  complete: boolean;
  timedOut?: boolean;
  retriesExhausted?: boolean;
  quarantinedCount?: number;
  quarantinedByStage?: { parse?: number; import?: number };
};

export type { MaintenanceProgress } from "./parse-maintenance-progress";

export function parseIngest(status: unknown): IngestProgress | null {
  return readRuntimeStatus(status).ingest ?? null;
}

export function parseMaintenance(status: unknown): MaintenanceProgress | null {
  return parseMaintenanceProgress(readRuntimeStatus(status).maintenance);
}

export function useIngestProgress(active: boolean): IngestProgress | null {
  return useRuntimeStatusValue(active, parseIngest);
}

export function useMaintenanceProgress(
  active: boolean
): MaintenanceProgress | null {
  return useRuntimeStatusValue(active, parseMaintenance);
}

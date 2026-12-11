import {
  isCountablePopulation,
  type MaintenanceCountlessPayload,
  MaintenancePhase,
  type MaintenanceProgressPayload,
  type MaintenanceRebuildPayload,
} from "../../shared/maintenance-progress-contract.js";
import { gatewayLog } from "../logging/gateway-logger.js";

export type AgentDashboardMaintenanceProgress = MaintenanceProgressPayload;

export type MaintenanceProgressState = {
  read: () => AgentDashboardMaintenanceProgress;
  setPhase: (generation: number, phase: MaintenancePhase) => void;
  setPhaseProgress: (
    generation: number,
    phase: typeof MaintenancePhase.Rebuild,
    progress: { processed: number; total: number }
  ) => void;
  clear: () => void;
};

export type MaintenanceProgressStateDeps = {
  logInvariantViolation?: (message: string) => void;
};

export const MAINTENANCE_PROGRESS_LOG_TAG = "maintenance-progress";

function livePhasePayload(
  phase: MaintenancePhase
): MaintenanceCountlessPayload | MaintenanceRebuildPayload {
  if (phase === MaintenancePhase.Rebuild) {
    return { active: true, phase };
  }
  return { active: true, phase };
}

export function createMaintenanceProgressState(
  isActive: (generation: number) => boolean,
  deps: MaintenanceProgressStateDeps = {}
): MaintenanceProgressState {
  const logInvariantViolation =
    deps.logInvariantViolation ??
    ((message: string) =>
      gatewayLog.warn(MAINTENANCE_PROGRESS_LOG_TAG, message));
  let progress: AgentDashboardMaintenanceProgress = {
    active: false,
    phase: null,
  };
  return {
    read: () => progress,
    setPhase: (generation, phase) => {
      if (!isActive(generation)) {
        return;
      }
      progress = livePhasePayload(phase);
    },
    setPhaseProgress: (generation, phase, { processed, total }) => {
      if (!isActive(generation) || progress.phase !== phase) {
        return;
      }
      if (!isCountablePopulation(processed, total)) {
        logInvariantViolation(
          `rejected uncountable ${phase} population to indeterminate: processed=${processed} total=${total}`
        );
        progress = { active: true, phase };
        return;
      }
      progress = { active: true, phase, processed, total };
    },
    clear: () => {
      progress = { active: false, phase: null };
    },
  };
}

import {
  createPackScanCoordinator,
  type PackScanCoordinator,
} from "../packs/pack-scan-coordinator.js";
import { createUtilityProcessPackScanRunner } from "../packs/utility-process-pack-scan-runner.js";
import type { UtilityProcessForkFn } from "../utility-process/node-utility-process-fork.js";

export type AgentDashboardStoreCoordinators = {
  packScan: PackScanCoordinator;
};

export function createAgentDashboardStoreCoordinators(deps: {
  golden: unknown;
  rawStoreOp: (name: string, args?: unknown[]) => Promise<unknown>;
  log: (scope: string, message: string) => void;
  forkWorker?: UtilityProcessForkFn;
}): AgentDashboardStoreCoordinators {
  const packScan = createPackScanCoordinator({
    rawStoreOp: deps.rawStoreOp,
    createRunner: deps.golden
      ? () => null
      : () =>
          createUtilityProcessPackScanRunner({
            log: (message) => deps.log("pack-scan", message),
            ...(deps.forkWorker ? { forkWorker: deps.forkWorker } : {}),
          }),
    log: (message) => deps.log("pack-scan", message),
  });

  return { packScan };
}

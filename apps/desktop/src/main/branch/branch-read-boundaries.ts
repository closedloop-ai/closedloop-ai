import { performance } from "node:perf_hooks";
import { isDbHostShutdownError } from "../../shared/db-host-shutdown-error.js";
import {
  SHARED_BRANCHES_SOURCE_ERROR_CODE,
  SHARED_BRANCHES_TRANSIENT_ERROR_CODE,
} from "../../shared/shared-branches-contract.js";
import { isTransientDbHostError } from "../../shared/transient-db-host-error.js";
import { writePersistentLog } from "../logging/durable-log-sink.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import {
  BranchDefaultEligibilityUnavailableError,
  formatBranchDefaultEligibilityDiagnostic,
} from "./branch-default-eligibility-diagnostic.js";

export function rethrowAsBranchSourceError(
  label: string,
  error: unknown
): never {
  writePersistentLog(
    "error",
    "branch-source-error",
    branchSourcePersistentLogMessage(label, error)
  );
  if (isDbHostShutdownError(error)) {
    throw error;
  }
  const code = isTransientDbHostError(error)
    ? SHARED_BRANCHES_TRANSIENT_ERROR_CODE
    : SHARED_BRANCHES_SOURCE_ERROR_CODE;
  throw new Error(code, { cause: error });
}

export function startBranchDetailPerf(id: string): {
  mark: (label: string, count?: number) => void;
  done: (outcome: string, counts?: Record<string, number>) => void;
} {
  const startedAt = performance.now();
  let previousStageAt = startedAt;
  const stages: string[] = [];
  return {
    mark(label, count) {
      const now = performance.now();
      const durationMs = (now - previousStageAt).toFixed(1);
      stages.push(
        count == null
          ? `${label}=${durationMs}ms`
          : `${label}=${durationMs}ms(${count})`
      );
      previousStageAt = now;
    },
    done(outcome, counts) {
      const totalMs = (performance.now() - startedAt).toFixed(1);
      gatewayLog.debug("branches-perf", () => {
        const tail = counts
          ? ` ${Object.entries(counts)
              .map(([key, value]) => `${key}=${value}`)
              .join(" ")}`
          : "";
        return `detail ${outcome} id=${id} total=${totalMs}ms ${stages.join(" ")}${tail}`;
      });
    },
  };
}

function branchSourcePersistentCategory(
  error: unknown
): BranchSourcePersistentCategory {
  if (isDbHostShutdownError(error)) {
    return BranchSourcePersistentCategory.DbHostShutdown;
  }
  if (isTransientDbHostError(error)) {
    return BranchSourcePersistentCategory.DbHostTransient;
  }
  return BranchSourcePersistentCategory.SourceFailure;
}

function safeBranchSourceOperation(label: string): string {
  switch (label) {
    case "getSharedBranchAnalytics":
    case "getSharedBranchDetail":
    case "getSharedBranches":
    case "getSharedBranchesServerPage":
    case "getSharedBranchesServerListData":
    case "getSharedBranchUsage":
      return label;
    default:
      return "unknown";
  }
}

export const BranchSourcePersistentCategory = {
  DbHostShutdown: "db_host_shutdown",
  DbHostTransient: "db_host_transient",
  EligibilityUnavailable: "repository_default_eligibility_unavailable",
  SourceFailure: "source_failure",
} as const;
export type BranchSourcePersistentCategory =
  (typeof BranchSourcePersistentCategory)[keyof typeof BranchSourcePersistentCategory];

export function branchSourcePersistentLogMessage(
  label: string,
  error: unknown
): string {
  const operation = safeBranchSourceOperation(label);
  if (error instanceof BranchDefaultEligibilityUnavailableError) {
    return `operation=${operation} category=${BranchSourcePersistentCategory.EligibilityUnavailable} ${formatBranchDefaultEligibilityDiagnostic(error.diagnostic)}`;
  }
  const category = branchSourcePersistentCategory(error);
  return `operation=${operation} category=${category}`;
}

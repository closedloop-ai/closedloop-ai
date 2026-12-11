import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GATE_KEY = "__clE2eInsightsReadFailureGate";

export function insightsReadFailureGateLaunchArgs(enabled: boolean): string[] {
  return enabled
    ? ["-r", path.join(__dirname, "insights-read-failure-gate-preload.cjs")]
    : [];
}

export function insightsReadFailureGateEnv(
  enabled: boolean
): Record<string, string> {
  return enabled ? { CL_E2E_INSIGHTS_READ_FAILURE_GATE: "1" } : {};
}

export type InsightsReadFailureGateStats = {
  failed: number;
  succeeded: number;
};

type GateOperation = "release" | "stats";

function callGate(
  app: ElectronApplication,
  operation: GateOperation
): Promise<InsightsReadFailureGateStats> {
  return app.evaluate(
    (_electron, request) => {
      const gate:
        | {
            release: () => number;
            stats: () => { failed: number; succeeded: number };
          }
        | undefined = Reflect.get(globalThis, request.key);
      if (!gate) {
        throw new Error(
          "the insights read failure gate preload was never installed"
        );
      }
      if (request.operation === "release") {
        gate.release();
      }
      return gate.stats();
    },
    { key: GATE_KEY, operation }
  );
}

export function releaseInsightsRead(
  app: ElectronApplication
): Promise<InsightsReadFailureGateStats> {
  return callGate(app, "release");
}

export function readInsightsReadFailureGateStats(
  app: ElectronApplication
): Promise<InsightsReadFailureGateStats> {
  return callGate(app, "stats");
}

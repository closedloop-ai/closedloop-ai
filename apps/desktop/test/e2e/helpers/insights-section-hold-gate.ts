import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GATE_KEY = "__clE2eInsightsSectionHoldGate";

export type InsightsSectionHoldStats = {
  held: number;
  parked: number;
};

export function insightsSectionHoldGateLaunchArgs(
  section: string | undefined
): string[] {
  return section
    ? ["-r", path.join(__dirname, "insights-section-hold-gate-preload.cjs")]
    : [];
}

export function insightsSectionHoldGateEnv(
  section: string | undefined
): Record<string, string> {
  return section ? { CL_E2E_INSIGHTS_HOLD_SECTION: section } : {};
}

export function readInsightsSectionHold(
  app: ElectronApplication
): Promise<InsightsSectionHoldStats> {
  return callGate(app, "stats");
}

export function releaseInsightsSectionHold(
  app: ElectronApplication
): Promise<InsightsSectionHoldStats> {
  return callGate(app, "release");
}

function callGate(
  app: ElectronApplication,
  operation: "release" | "stats"
): Promise<InsightsSectionHoldStats> {
  return app.evaluate(
    (_electron, request) => {
      const gate:
        | {
            release: () => InsightsSectionHoldStats;
            stats: () => InsightsSectionHoldStats;
          }
        | undefined = Reflect.get(globalThis, request.key);
      if (!gate) {
        throw new Error(
          "the insights section hold gate preload was never installed"
        );
      }
      return request.operation === "release" ? gate.release() : gate.stats();
    },
    { key: GATE_KEY, operation }
  );
}

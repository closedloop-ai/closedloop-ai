import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GATE_KEY = "__clE2eSessionsListFailureGate";

export function sessionsListFailureGateLaunchArgs(enabled: boolean): string[] {
  return enabled
    ? ["-r", path.join(__dirname, "sessions-list-failure-gate-preload.cjs")]
    : [];
}

export function sessionsListFailureGateEnv(
  enabled: boolean
): Record<string, string> {
  return enabled ? { CL_E2E_SESSIONS_LIST_FAILURE_GATE: "1" } : {};
}

export type SessionsListFailureGateStats = {
  failed: number;
  succeeded: number;
};

type GateOperation = "arm" | "stats";

function callGate(
  app: ElectronApplication,
  operation: GateOperation
): Promise<SessionsListFailureGateStats> {
  return app.evaluate(
    (_electron, request) => {
      const gate:
        | {
            arm: () => number;
            stats: () => { failed: number; succeeded: number };
          }
        | undefined = Reflect.get(globalThis, request.key);
      if (!gate) {
        throw new Error(
          "the Sessions list failure gate preload was never installed"
        );
      }
      if (request.operation === "arm") {
        gate.arm();
      }
      return gate.stats();
    },
    { key: GATE_KEY, operation }
  );
}

export function armSessionsListFailure(
  app: ElectronApplication
): Promise<SessionsListFailureGateStats> {
  return callGate(app, "arm");
}

export function readSessionsListFailureGateStats(
  app: ElectronApplication
): Promise<SessionsListFailureGateStats> {
  return callGate(app, "stats");
}

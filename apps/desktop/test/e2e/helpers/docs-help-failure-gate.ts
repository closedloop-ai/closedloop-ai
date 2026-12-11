import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GATE_KEY = "__clE2eDocsHelpFailureGate";

export const DocsHelpFailureOperation = {
  GetPage: "getPage",
  Search: "search",
} as const;

export type DocsHelpFailureOperation =
  (typeof DocsHelpFailureOperation)[keyof typeof DocsHelpFailureOperation];

export function docsHelpFailureGateLaunchArgs(enabled: boolean): string[] {
  return enabled
    ? ["-r", path.join(__dirname, "docs-help-failure-gate-preload.cjs")]
    : [];
}

export function docsHelpFailureGateEnv(
  enabled: boolean
): Record<string, string> {
  return enabled ? { CL_E2E_DOCS_HELP_FAILURE_GATE: "1" } : {};
}

export type DocsHelpFailureGateStats = {
  failed: number;
  succeeded: number;
};

type GateAction = "arm" | "disarm" | "stats";

function callGate(
  app: ElectronApplication,
  action: GateAction,
  operation: DocsHelpFailureOperation
): Promise<DocsHelpFailureGateStats> {
  return app.evaluate(
    (_electron, request) => {
      const gate:
        | {
            arm: (operation: string) => void;
            disarm: (operation: string) => void;
            stats: (operation: string) => {
              failed: number;
              succeeded: number;
            };
          }
        | undefined = Reflect.get(globalThis, request.key);
      if (!gate) {
        throw new Error(
          "the docs-help failure gate preload was never installed"
        );
      }
      if (request.action === "arm") {
        gate.arm(request.operation);
      }
      if (request.action === "disarm") {
        gate.disarm(request.operation);
      }
      return gate.stats(request.operation);
    },
    { action, key: GATE_KEY, operation }
  );
}

export function armDocsHelpFailure(
  app: ElectronApplication,
  operation: DocsHelpFailureOperation
): Promise<DocsHelpFailureGateStats> {
  return callGate(app, "arm", operation);
}

export function disarmDocsHelpFailure(
  app: ElectronApplication,
  operation: DocsHelpFailureOperation
): Promise<DocsHelpFailureGateStats> {
  return callGate(app, "disarm", operation);
}

export function readDocsHelpFailureGateStats(
  app: ElectronApplication,
  operation: DocsHelpFailureOperation
): Promise<DocsHelpFailureGateStats> {
  return callGate(app, "stats", operation);
}

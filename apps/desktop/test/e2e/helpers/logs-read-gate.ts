import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GATE_KEY = "__clE2eLogsReadGate";

const GATE_MISSING = "the logs read gate preload was never installed";

export type E2eLogEntry = {
  timestamp: string;
  level: string;
  tag: string;
  message: string;
};

export function logsReadGateLaunchArgs(enabled: boolean): string[] {
  return enabled
    ? ["-r", path.join(__dirname, "logs-read-gate-preload.cjs")]
    : [];
}

export function logsReadGateEnv(enabled: boolean): Record<string, string> {
  return enabled ? { CL_E2E_LOGS_READ_GATE: "1" } : {};
}

export function setLogsPayload(
  app: ElectronApplication,
  entries: E2eLogEntry[]
): Promise<void> {
  return app.evaluate(
    (_electron, { key, rows, missing }) => {
      const gate: { setPayload: (value: unknown[]) => void } | undefined =
        Reflect.get(globalThis, key);
      if (!gate) {
        throw new Error(missing);
      }
      gate.setPayload(rows);
    },
    { key: GATE_KEY, missing: GATE_MISSING, rows: entries }
  );
}

export function holdLogsReads(app: ElectronApplication): Promise<void> {
  return app.evaluate(
    (_electron, { key, missing }) => {
      const gate: { hold: () => void } | undefined = Reflect.get(
        globalThis,
        key
      );
      if (!gate) {
        throw new Error(missing);
      }
      gate.hold();
    },
    { key: GATE_KEY, missing: GATE_MISSING }
  );
}

export function pendingLogsReads(app: ElectronApplication): Promise<number> {
  return app.evaluate(
    (_electron, { key, missing }) => {
      const gate: { pendingCount: () => number } | undefined = Reflect.get(
        globalThis,
        key
      );
      if (!gate) {
        throw new Error(missing);
      }
      return gate.pendingCount();
    },
    { key: GATE_KEY, missing: GATE_MISSING }
  );
}

export function releaseLogsReads(
  app: ElectronApplication,
  entries: E2eLogEntry[]
): Promise<number> {
  return app.evaluate(
    (_electron, { key, rows, missing }) => {
      const gate: { release: (value: unknown[]) => number } | undefined =
        Reflect.get(globalThis, key);
      if (!gate) {
        throw new Error(missing);
      }
      return gate.release(rows);
    },
    { key: GATE_KEY, missing: GATE_MISSING, rows: entries }
  );
}

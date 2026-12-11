import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GATE_KEY = "__clE2eLocalSessionSourceGate";

export function localSessionSourceGateLaunchArgs(enabled: boolean): string[] {
  return enabled
    ? ["-r", path.join(__dirname, "local-session-source-gate-preload.cjs")]
    : [];
}

export function localSessionSourceGateEnv(
  enabled: boolean
): Record<string, string> {
  return enabled ? { CL_E2E_LOCAL_SESSION_SOURCE_GATE: "1" } : {};
}

export type LocalSessionSourceGateStats = {
  heldProbes: number;
  heldSessionListReads: number;
  heldZeroSessionListReads: number;
};

export function readLocalSessionSourceGateStats(
  app: ElectronApplication
): Promise<LocalSessionSourceGateStats> {
  return app.evaluate((_electron, key) => {
    const gate: { stats: () => LocalSessionSourceGateStats } | undefined =
      Reflect.get(globalThis, key);
    if (!gate) {
      throw new Error(
        "the local session-source gate preload was never installed"
      );
    }
    return gate.stats();
  }, GATE_KEY);
}

export function releaseLocalSessionSource(
  app: ElectronApplication
): Promise<number> {
  return app.evaluate((_electron, key) => {
    const gate: { release: () => number } | undefined = Reflect.get(
      globalThis,
      key
    );
    if (!gate) {
      throw new Error(
        "the local session-source gate preload was never installed"
      );
    }
    return gate.release();
  }, GATE_KEY);
}

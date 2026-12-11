import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GATE_KEY = "__clE2eDesktopAuthStateGate";

type DesktopAuthStateGate = {
  held: boolean;
  pullsHeld: number;
  probePushSuppression: () => number;
  release: () => number;
};

export function desktopAuthStateGateLaunchArgs(enabled: boolean): string[] {
  return enabled
    ? ["-r", path.join(__dirname, "desktop-auth-state-gate-preload.cjs")]
    : [];
}

export function desktopAuthStateGateEnv(
  enabled: boolean
): Record<string, string> {
  return enabled ? { CL_E2E_DESKTOP_AUTH_STATE_GATE: "1" } : {};
}

type AuthGateOperation = "probePushSuppression" | "pullsHeld" | "release";

function callGate(
  app: ElectronApplication,
  operation: AuthGateOperation
): Promise<number> {
  return app.evaluate(
    (_electron, request) => {
      const gate: DesktopAuthStateGate | undefined = Reflect.get(
        globalThis,
        request.key
      );
      if (!gate) {
        throw new Error(
          "the desktop auth-state gate preload was never installed"
        );
      }
      if (request.operation === "release") {
        return gate.release();
      }
      if (request.operation === "probePushSuppression") {
        return gate.probePushSuppression();
      }
      return gate.pullsHeld;
    },
    { key: GATE_KEY, operation }
  );
}

export function readAuthPullsHeld(app: ElectronApplication): Promise<number> {
  return callGate(app, "pullsHeld");
}

export function probeAuthPushSuppression(
  app: ElectronApplication
): Promise<number> {
  return callGate(app, "probePushSuppression");
}

export function releaseDesktopAuthState(
  app: ElectronApplication
): Promise<number> {
  return callGate(app, "release");
}

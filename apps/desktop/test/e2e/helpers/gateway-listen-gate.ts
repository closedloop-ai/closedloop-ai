import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";
import { E2E_EPHEMERAL_LOOPBACK_PORTS_ARG } from "../../../src/main/lifecycle/loopback-port-isolation.js";
import { PORT_PROBE_ORDER } from "../../../src/shared/contracts.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GATE_KEY = "__clE2eGatewayListenGate";

const GATE_MISSING = "the gateway listen gate preload was never installed";

export function gatewayListenGateLaunchArgs(): string[] {
  return ["-r", path.join(__dirname, "gateway-listen-gate-preload.cjs")];
}

export function gatewayListenGateEnv(
  enabled: boolean,
  userDataDir: string
): Record<string, string> {
  return {
    CL_E2E_GATEWAY_LISTEN_GATE_PORTS: JSON.stringify({
      ports: PORT_PROBE_ORDER,
      held: enabled,
      ephemeralLoopbackPortsArg: E2E_EPHEMERAL_LOOPBACK_PORTS_ARG,
      userDataDir,
    }),
  };
}

export function parkedGatewayListens(
  app: ElectronApplication
): Promise<number> {
  return app.evaluate(
    (_electron, { key, missing }) => {
      const gate: { parkedCount: () => number } | undefined = Reflect.get(
        globalThis,
        key
      );
      if (!gate) {
        throw new Error(missing);
      }
      return gate.parkedCount();
    },
    { key: GATE_KEY, missing: GATE_MISSING }
  );
}

export function releaseGatewayListen(
  app: ElectronApplication
): Promise<number> {
  return app.evaluate(
    (_electron, { key, missing }) => {
      const gate: { release: () => number } | undefined = Reflect.get(
        globalThis,
        key
      );
      if (!gate) {
        throw new Error(missing);
      }
      return gate.release();
    },
    { key: GATE_KEY, missing: GATE_MISSING }
  );
}

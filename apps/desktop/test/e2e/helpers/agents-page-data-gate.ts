import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GATE_KEY = "__clE2eAgentsPageDataGate";

export type AgentsPageDataRequest = {
  page?: number;
  pageSize?: number;
  sortBy?: string;
  sortDir?: string;
};

type AgentsPageDataGate = {
  dispatched: number;
  settled: number;
  requests: unknown[];
  resume: () => number;
};

export function agentsPageDataGateLaunchArgs(enabled: boolean): string[] {
  return enabled
    ? ["-r", path.join(__dirname, "agents-page-data-gate-preload.cjs")]
    : [];
}

export function readAgentsPageDataRequests(
  app: ElectronApplication
): Promise<AgentsPageDataRequest[]> {
  return app.evaluate((_electron, key) => {
    const gate: AgentsPageDataGate | undefined = Reflect.get(globalThis, key);
    if (!gate) {
      throw new Error("the Agents pageData gate preload was never installed");
    }
    return gate.requests.map((entry) =>
      entry && typeof entry === "object" ? (entry as AgentsPageDataRequest) : {}
    );
  }, GATE_KEY);
}

export function resumeAgentsPageDataReads(
  app: ElectronApplication
): Promise<number> {
  return app.evaluate((_electron, key) => {
    const gate: AgentsPageDataGate | undefined = Reflect.get(globalThis, key);
    if (!gate) {
      throw new Error("the Agents pageData gate preload was never installed");
    }
    return gate.resume();
  }, GATE_KEY);
}

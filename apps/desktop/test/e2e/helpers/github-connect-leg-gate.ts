import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const GATE_KEY = "__clE2eGitHubConnectLegGate";

export const GitHubConnectLegGateMode = {
  SignInRejects: "sign-in-rejects",
  ConnectRejects: "connect-rejects",
} as const;
export type GitHubConnectLegGateMode =
  (typeof GitHubConnectLegGateMode)[keyof typeof GitHubConnectLegGateMode];

export function githubConnectLegGateLaunchArgs(
  mode: GitHubConnectLegGateMode | undefined
): string[] {
  return mode
    ? ["-r", path.join(__dirname, "github-connect-leg-gate-preload.cjs")]
    : [];
}

export function githubConnectLegGateEnv(
  mode: GitHubConnectLegGateMode | undefined
): Record<string, string> {
  return mode ? { CL_E2E_GITHUB_CONNECT_LEG_GATE: mode } : {};
}

type GitHubConnectLegCounter =
  | "signInsRejected"
  | "signInsResolved"
  | "connectsReached";

export function readGitHubConnectLegCounter(
  app: ElectronApplication,
  counter: GitHubConnectLegCounter
): Promise<number> {
  return app.evaluate(
    (_electron, request) => {
      const gate: Record<string, number> | undefined = Reflect.get(
        globalThis,
        request.key
      );
      if (!gate) {
        throw new Error(
          "the GitHub connect leg gate preload was never installed"
        );
      }
      return gate[request.counter] ?? 0;
    },
    { counter, key: GATE_KEY }
  );
}

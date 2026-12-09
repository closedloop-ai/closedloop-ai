import {
  type McpRegistrationDeps,
  McpRegistrationState,
  registerClosedloopMcp,
} from "../mcp/closedloop-mcp-registration.js";

export const SetupStepOutcome = {
  Done: "done",

  Failed: "failed",
} as const;
export type SetupStepOutcome =
  (typeof SetupStepOutcome)[keyof typeof SetupStepOutcome];

export type SetupStepInput = {
  dataDir: string;
  out: (line: string) => void;
  err: (line: string) => void;
};

export type SetupStep = {
  name: string;
  run: (input: SetupStepInput) => Promise<SetupStepOutcome>;
};

/**
 * Registers the ClosedLoop MCP server in each installed harness (ISS-13460).
 * Success prints nothing; each harness that failed prints where and why, and
 * the step fails once every harness has been tried.
 */
export function createMcpRegistrationSetupStep(
  overrides?: Partial<McpRegistrationDeps>
): SetupStep {
  return {
    // The ticket's own name for what it installs (ISS-13460).
    name: "ClosedLoop MCP",
    run: async ({ err }) => {
      const results = await registerClosedloopMcp(overrides);
      let failed = false;
      for (const result of results) {
        if (result.state === McpRegistrationState.Failed) {
          failed = true;
          err(result.detail);
        }
      }
      return failed ? SetupStepOutcome.Failed : SetupStepOutcome.Done;
    },
  };
}

export const DAEMON_SETUP_STEPS: readonly SetupStep[] = [
  createMcpRegistrationSetupStep(),
];

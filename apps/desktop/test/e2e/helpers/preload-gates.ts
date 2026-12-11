import { agentsPageDataGateLaunchArgs } from "./agents-page-data-gate";
import { branchesPageDataGateLaunchArgs } from "./branches-page-data-gate";
import {
  desktopAuthStateGateEnv,
  desktopAuthStateGateLaunchArgs,
} from "./desktop-auth-state-gate";
import {
  docsHelpFailureGateEnv,
  docsHelpFailureGateLaunchArgs,
} from "./docs-help-failure-gate";
import {
  gatewayListenGateEnv,
  gatewayListenGateLaunchArgs,
} from "./gateway-listen-gate";
import {
  type GitHubConnectLegGateMode,
  githubConnectLegGateEnv,
  githubConnectLegGateLaunchArgs,
} from "./github-connect-leg-gate";
import {
  insightsReadFailureGateEnv,
  insightsReadFailureGateLaunchArgs,
} from "./insights-read-failure-gate";
import {
  insightsSectionHoldGateEnv,
  insightsSectionHoldGateLaunchArgs,
} from "./insights-section-hold-gate";
import {
  localSessionSourceGateEnv,
  localSessionSourceGateLaunchArgs,
} from "./local-session-source-gate";
import { logsReadGateEnv, logsReadGateLaunchArgs } from "./logs-read-gate";
import {
  sessionsListFailureGateEnv,
  sessionsListFailureGateLaunchArgs,
} from "./sessions-list-failure-gate";
import {
  sessionsPageDataGateEnv,
  sessionsPageDataGateLaunchArgs,
} from "./sessions-page-data-gate";
import {
  signInAccountConfirmationGateEnv,
  signInAccountConfirmationGateLaunchArgs,
} from "./sign-in-account-confirmation-gate";
import {
  windowShowRecorderEnv,
  windowShowRecorderLaunchArgs,
} from "./window-show-recorder";

export type PreloadGateOptions = {
  sessionsPageDataGate?: boolean;
  sessionsListFailureGate?: boolean;
  docsHelpFailureGate?: boolean;
  branchesPageDataGate?: boolean;
  agentsPageDataGate?: boolean;
  desktopAuthStateGate?: boolean;
  githubConnectLegGate?: GitHubConnectLegGateMode;
  signInAccountConfirmationGate?: boolean;
  localSessionSourceGate?: boolean;
  logsReadGate?: boolean;
  insightsReadFailureGate?: boolean;
  insightsSectionHold?: string;
  gatewayListenGate?: boolean;
  windowShowRecorder?: boolean;
};

export function preloadGateLaunchArgs(options: PreloadGateOptions): string[] {
  return [
    ...agentsPageDataGateLaunchArgs(options.agentsPageDataGate === true),
    ...branchesPageDataGateLaunchArgs(options.branchesPageDataGate === true),
    ...desktopAuthStateGateLaunchArgs(options.desktopAuthStateGate === true),
    ...githubConnectLegGateLaunchArgs(options.githubConnectLegGate),
    ...signInAccountConfirmationGateLaunchArgs(
      options.signInAccountConfirmationGate === true
    ),
    ...sessionsPageDataGateLaunchArgs(options.sessionsPageDataGate === true),
    ...sessionsListFailureGateLaunchArgs(
      options.sessionsListFailureGate === true
    ),
    ...docsHelpFailureGateLaunchArgs(options.docsHelpFailureGate === true),
    ...localSessionSourceGateLaunchArgs(
      options.localSessionSourceGate === true
    ),
    ...logsReadGateLaunchArgs(options.logsReadGate === true),
    ...insightsReadFailureGateLaunchArgs(
      options.insightsReadFailureGate === true
    ),
    ...gatewayListenGateLaunchArgs(),
    ...insightsSectionHoldGateLaunchArgs(options.insightsSectionHold),
    ...windowShowRecorderLaunchArgs(options.windowShowRecorder === true),
  ];
}

export function preloadGateEnv(
  options: PreloadGateOptions,
  userDataDir: string
): Record<string, string> {
  return {
    ...sessionsPageDataGateEnv(options.sessionsPageDataGate === true),
    ...desktopAuthStateGateEnv(options.desktopAuthStateGate === true),
    ...githubConnectLegGateEnv(options.githubConnectLegGate),
    ...signInAccountConfirmationGateEnv(
      options.signInAccountConfirmationGate === true
    ),
    ...sessionsListFailureGateEnv(options.sessionsListFailureGate === true),
    ...docsHelpFailureGateEnv(options.docsHelpFailureGate === true),
    ...localSessionSourceGateEnv(options.localSessionSourceGate === true),
    ...logsReadGateEnv(options.logsReadGate === true),
    ...insightsReadFailureGateEnv(options.insightsReadFailureGate === true),
    ...gatewayListenGateEnv(options.gatewayListenGate === true, userDataDir),
    ...insightsSectionHoldGateEnv(options.insightsSectionHold),
    ...windowShowRecorderEnv(options.windowShowRecorder === true),
  };
}

import { DesktopAuthStatus } from "../../shared/contracts.js";

export function isHttpAgentSessionSyncReady(input: {
  authStatus: DesktopAuthStatus;
  hasComputeTargetIdentity: boolean;
}): boolean {
  return (
    input.authStatus === DesktopAuthStatus.Authenticated &&
    input.hasComputeTargetIdentity
  );
}

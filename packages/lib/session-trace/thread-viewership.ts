import type { HarnessLaunchAttribution } from "../harness/launch-attribution.js";
import { isAgentDrivenLaunch } from "../harness/launch-attribution.js";

export function isUnattendedAgentThread(
  attribution: HarnessLaunchAttribution | undefined,
  viewedByUser: boolean
): boolean {
  return !viewedByUser && isAgentDrivenLaunch(attribution);
}

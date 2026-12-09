import type { DesktopSettings } from "../../shared/contracts.js";
import { normalizeScopePath } from "../../shared/sandbox-policy.js";

export type DesktopSetupReadinessInput = Pick<
  DesktopSettings,
  "onboardingCompleted" | "sandboxBaseDirectory"
> & {
  hasApiKey: boolean;
};

export function isDesktopSetupCompleteFromState(
  input: DesktopSetupReadinessInput
): boolean {
  const sandboxBaseDirectory = normalizeScopePath(input.sandboxBaseDirectory);
  return (
    Boolean(input.onboardingCompleted) ||
    (sandboxBaseDirectory !== null && input.hasApiKey)
  );
}

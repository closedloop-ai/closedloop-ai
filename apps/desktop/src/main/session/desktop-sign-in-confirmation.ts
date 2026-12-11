import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity";
import type { DesktopSessionTokens } from "./desktop-session-client.js";

export type DesktopSignInConfirmation = {
  onAwaitingConfirmation?: () => void;
};

export function isRedeemedAccount(
  account: DesktopIdentity | null,
  tokens: DesktopSessionTokens
): account is DesktopIdentity {
  return (
    account !== null &&
    account.userId === tokens.userId &&
    account.organizationId === tokens.organizationId
  );
}

export function waitForSignInConfirmation(signal: AbortSignal): {
  decision: Promise<boolean>;
  confirm: () => void;
} {
  let settle: (confirmed: boolean) => void = () => undefined;
  const decision = new Promise<boolean>((resolve) => {
    settle = resolve;
  });
  const onAbort = () => settle(false);
  if (signal.aborted) {
    settle(false);
  } else {
    signal.addEventListener("abort", onAbort, { once: true });
  }
  return {
    decision,
    confirm: () => {
      signal.removeEventListener("abort", onAbort);
      settle(!signal.aborted);
    },
  };
}

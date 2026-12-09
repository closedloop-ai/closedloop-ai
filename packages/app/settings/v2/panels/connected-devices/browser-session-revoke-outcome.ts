import { BrowserSessionErrorCode } from "@repo/api/src/types/browser-session";
import { ApiError } from "../../../../shared/api/api-error";
import {
  classifySettingsPanelError,
  SettingsPanelDataState,
} from "../../lib/settings-panel-data-state";

export type BrowserSessionRevokeOutcome =
  | { kind: "coded"; code: BrowserSessionErrorCode; message: string }
  | { kind: "state"; state: SettingsPanelDataState };

const BROWSER_SESSION_REVOKE_MESSAGE: Record<
  BrowserSessionErrorCode,
  string | null
> = {
  [BrowserSessionErrorCode.CurrentSessionNotRevocable]:
    "That's the session you're signed in with right now. Use Sign out to end it. Nothing was changed.",
  [BrowserSessionErrorCode.SessionNotFound]:
    "That session is no longer active, so there was nothing to sign out. The list has been refreshed.",
  [BrowserSessionErrorCode.ProviderUnavailable]: null,
};

const BROWSER_SESSION_ERROR_CODES: readonly string[] = Object.values(
  BrowserSessionErrorCode
);

export const BROWSER_SESSION_REVOKE_FORBIDDEN_MESSAGE =
  "You aren't allowed to sign that session out. Nothing was changed.";

export function classifyBrowserSessionRevokeError(
  error: unknown
): BrowserSessionRevokeOutcome {
  const state = classifySettingsPanelError(error);
  if (state !== SettingsPanelDataState.Failed) {
    return { kind: "state", state };
  }
  const code = toBrowserSessionErrorCode(
    error instanceof ApiError ? error.code : undefined
  );
  const message = code === null ? null : BROWSER_SESSION_REVOKE_MESSAGE[code];
  if (code === null || message === null) {
    return { kind: "state", state };
  }
  return { kind: "coded", code, message };
}

function toBrowserSessionErrorCode(
  value: unknown
): BrowserSessionErrorCode | null {
  return typeof value === "string" &&
    BROWSER_SESSION_ERROR_CODES.includes(value)
    ? (value as BrowserSessionErrorCode)
    : null;
}

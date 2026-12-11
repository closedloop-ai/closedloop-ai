import {
  type AppTelemetry,
  AppTelemetrySchema,
  AuthOutcome,
  AuthReason,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { DesktopSignInFraming } from "@repo/api/src/types/desktop-authorize-url";
import type { DesktopBrowserSignInFailure } from "../../shared/contracts.js";
import { DesktopSessionRequestError } from "../session/desktop-session-client.js";

export const AUTH_FAILURE_EVENT_NAME = "auth.failure";
export const AUTH_FAILURE_LOGGER_NAME = "closedloop-desktop-auth";

export const AUTH_FAILURE_DEDUPE_WINDOW_MS = 5 * 60_000;

export type DesktopAuthFailureEventInput = {
  outcome: AuthOutcome;
  reason: AuthReason;
};

export type DesktopAuthFailureRecord = {
  name: string;
  attributes: AppTelemetry;
};

export type AuthFailureDeliveryCounters = {
  sent: number;
  dropped: number;
};

export type AuthFailureTelemetryOptions = {
  emit: (input: DesktopAuthFailureEventInput) => boolean;
  getDeliveryCounters?: () => AuthFailureDeliveryCounters;
  now?: () => number;
};

export type AuthFailureTelemetry = {
  report: (input: DesktopAuthFailureEventInput) => void;
};

export function buildAuthFailureRecord(
  input: DesktopAuthFailureEventInput
): DesktopAuthFailureRecord {
  return {
    name: AUTH_FAILURE_EVENT_NAME,
    attributes: AppTelemetrySchema.parse({
      [TelemetryAttribute.AuthOutcome]: input.outcome,
      [TelemetryAttribute.AuthReason]: input.reason,
    }),
  };
}

export function authReasonForSessionRequestError(
  error: DesktopSessionRequestError
): AuthReason {
  if (!Object.hasOwn(SESSION_REQUEST_AUTH_REASON, error)) {
    return AuthReason.Unknown;
  }
  return SESSION_REQUEST_AUTH_REASON[error];
}

export function createAuthFailureTelemetry(
  options: AuthFailureTelemetryOptions
): AuthFailureTelemetry {
  const now = options.now ?? Date.now;
  const lastEmitted = new Map<string, AuthFailureEmitMark>();

  return {
    report(input) {
      const key = `${input.outcome}:${input.reason}`;
      const at = now();
      const previous = lastEmitted.get(key);
      if (previous !== undefined && isSuppressed(previous, at, options)) {
        return;
      }
      if (options.emit(input)) {
        lastEmitted.set(key, { at, delivery: options.getDeliveryCounters?.() });
      }
    },
  };
}

const SESSION_REQUEST_AUTH_REASON: Record<
  DesktopSessionRequestError,
  AuthReason
> = {
  [DesktopSessionRequestError.PopUnavailable]: AuthReason.PopUnavailable,
  [DesktopSessionRequestError.PopRejected]: AuthReason.PopRejected,
  [DesktopSessionRequestError.AlreadyUsed]: AuthReason.AlreadyUsed,
  [DesktopSessionRequestError.OrgRequired]: AuthReason.OrgRequired,
  [DesktopSessionRequestError.Invalid]: AuthReason.CredentialInvalid,
  [DesktopSessionRequestError.BadRequest]: AuthReason.BadRequest,
  [DesktopSessionRequestError.Unavailable]: AuthReason.ServerUnavailable,
  [DesktopSessionRequestError.Network]: AuthReason.NetworkUnreachable,
};

type AuthFailureEmitMark = {
  at: number;
  delivery: AuthFailureDeliveryCounters | undefined;
};

function isWithinDedupeWindow(previousAt: number, at: number): boolean {
  const elapsedMs = at - previousAt;
  return elapsedMs >= 0 && elapsedMs < AUTH_FAILURE_DEDUPE_WINDOW_MS;
}

function isSuppressed(
  previous: AuthFailureEmitMark,
  at: number,
  options: AuthFailureTelemetryOptions
): boolean {
  return (
    isWithinDedupeWindow(previous.at, at) &&
    !hasTransportRefusedSince(previous, options.getDeliveryCounters?.())
  );
}

function hasTransportRefusedSince(
  previous: AuthFailureEmitMark,
  current: AuthFailureDeliveryCounters | undefined
): boolean {
  if (!(previous.delivery && current)) {
    return false;
  }
  return (
    current.sent === previous.delivery.sent &&
    current.dropped > previous.delivery.dropped
  );
}

export function signInExchangeFailedOutcome(
  accountCreated: boolean
): AuthOutcome {
  return accountCreated
    ? AuthOutcome.SignUpExchangeFailed
    : AuthOutcome.SignInExchangeFailed;
}

export function signInRedirectFailedOutcome(
  framing: DesktopSignInFraming | undefined
): AuthOutcome {
  return framing === DesktopSignInFraming.SignUp
    ? AuthOutcome.SignUpRedirectFailed
    : AuthOutcome.SignInRedirectFailed;
}

export function signInRedirectFailureReason(
  failure: DesktopBrowserSignInFailure
): AuthReason | null {
  return SIGN_IN_REDIRECT_FAILURE_REASON[failure];
}

const SIGN_IN_REDIRECT_FAILURE_REASON: Record<
  DesktopBrowserSignInFailure,
  AuthReason | null
> = {
  start_failed: AuthReason.SignInStartFailed,
  open_failed: AuthReason.BrowserOpenFailed,
  redirect_timeout: AuthReason.RedirectTimeout,
  state_mismatch: AuthReason.CallbackInvalid,
  unavailable: null,
  already_in_progress: null,
  expired: null,
  cancelled: null,
  declined: null,
  exchange_failed: null,
};

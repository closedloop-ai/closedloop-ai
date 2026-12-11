import { log } from "@repo/observability/log";
import { NextResponse } from "next/server";
import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";
import { scheduleLogFlush } from "@/lib/route-utils";

export const DESKTOP_NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export type OnboardingAttemptResponse = {
  onboardingAttemptId: string;
  expiresAt: string;
};

export type BootstrapClaimResponse = {
  apiKey: string;
  source: "DESKTOP_MANAGED";
  gatewayId: string;
};

export type DesktopManagedKeyProvisionResponse = BootstrapClaimResponse;

export type DesktopContractErrorBody<TCode extends string = string> = {
  code: TCode;
  retryable: boolean;
};

export function desktopContractError<TCode extends string>(
  status: number,
  code: TCode,
  retryable: boolean
): NextResponse<DesktopContractErrorBody<TCode>> {
  return NextResponse.json(
    { code, retryable },
    { status, headers: DESKTOP_NO_STORE_HEADERS }
  );
}

export function desktopContractSuccess<TBody>(
  body: TBody,
  status = 200
): NextResponse<TBody> {
  return NextResponse.json(body, {
    status,
    headers: DESKTOP_NO_STORE_HEADERS,
  });
}

export const DESKTOP_CONNECT_REJECTED_EVENT = "desktop_connect_rejected";

export const DesktopConnectStage = {
  OnboardingAttempt: "onboarding_attempt",
  DeviceOnboardingStart: "device_onboarding_start",
  SessionExchange: "session_exchange",
  Authorize: "authorize",
  BootstrapAuthorize: "bootstrap_authorize",
} as const;
export type DesktopConnectStage =
  (typeof DesktopConnectStage)[keyof typeof DesktopConnectStage];

export const DesktopConnectRejectionCause = {
  SessionLookupFaulted: "session_lookup_faulted",
  AttemptPersistFaulted: "attempt_persist_faulted",
} as const;
export type DesktopConnectRejectionCause =
  (typeof DesktopConnectRejectionCause)[keyof typeof DesktopConnectRejectionCause];

export function desktopConnectRejected<TCode extends string>(
  status: number,
  code: TCode,
  retryable: boolean,
  context: {
    stage: DesktopConnectStage;
    orgId?: string;
    cause?: DesktopConnectRejectionCause;
  }
): NextResponse<DesktopContractErrorBody<TCode>> {
  reportDesktopConnectRejection({
    stage: context.stage,
    reason: code,
    ...(context.orgId ? { orgId: context.orgId } : {}),
    ...(context.cause ? { cause: context.cause } : {}),
  });
  scheduleLogFlush();
  return desktopContractError(status, code, retryable);
}

type DesktopConnectRejectionScope = {
  stage: DesktopConnectStage;
  reason: string;
  cause?: DesktopConnectRejectionCause;
  orgId?: string;
};

const DESKTOP_CONNECT_KEY_DELIMITER = "|";

export const desktopConnectRejectionThrottle =
  new FixedWindowEmissionThrottle<DesktopConnectRejectionScope>({
    onFlush: (scope, occurrences, flushedBy) =>
      emitDesktopConnectRollup(scope, occurrences, flushedBy),
  });

function reportDesktopConnectRejection(
  scope: DesktopConnectRejectionScope
): void {
  try {
    const now = Date.now();
    const decision = desktopConnectRejectionThrottle.record(
      buildDesktopConnectKey(scope),
      scope,
      now
    );
    if (decision.flushedSuppressedCount > 0) {
      emitDesktopConnectRollup(
        scope,
        decision.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    if (decision.emit) {
      log.warn(DESKTOP_CONNECT_REJECTED_EVENT, {
        ...desktopConnectFields(scope),
        occurrences: 1,
      });
    }
    desktopConnectRejectionThrottle.drainExpired(now);
  } catch (error) {
    log.warn("[desktop-connect] Failed to report a rejection", {
      event: DESKTOP_CONNECT_REJECTED_EVENT,
      stage: scope.stage,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function buildDesktopConnectKey(scope: DesktopConnectRejectionScope): string {
  return [scope.stage, scope.reason, scope.cause ?? "", scope.orgId ?? ""].join(
    DESKTOP_CONNECT_KEY_DELIMITER
  );
}

function desktopConnectFields(scope: DesktopConnectRejectionScope) {
  return {
    reason: scope.reason,
    stage: scope.stage,
    ...(scope.orgId ? { orgId: scope.orgId } : {}),
    ...(scope.cause ? { cause: scope.cause } : {}),
  };
}

function emitDesktopConnectRollup(
  scope: DesktopConnectRejectionScope,
  occurrences: number,
  flushedBy: EmissionRollupCause
): void {
  log.warn(DESKTOP_CONNECT_REJECTED_EVENT, {
    ...desktopConnectFields(scope),
    occurrences,
    aggregated: true,
    flushedBy,
  });
}

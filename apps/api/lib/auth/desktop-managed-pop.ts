import { verify as verifySignature } from "node:crypto";
import { ApiKeySource } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import type { FeatureFlagIdentity } from "@/lib/feature-flag-identity";
import type { VerifiedApiKeyContextWithMetadata } from "./api-key-context";
import {
  BASE64URL_SIGNATURE_PATTERN,
  createEd25519PublicKey,
  POP_TIMESTAMP_FRESHNESS_SECONDS,
  readDesktopPopHeaders,
  TIMESTAMP_SECONDS_PATTERN,
} from "./desktop-pop-utils";

export type DesktopManagedPopMode = "monitor" | "enforce";

export type DesktopManagedPopReason =
  | "passed"
  | "not_applicable"
  | "missing_headers"
  | "malformed_headers"
  | "stale_timestamp"
  | "gateway_mismatch"
  | "invalid_signature"
  | "verifier_unavailable";

export type DesktopManagedPopDecision = {
  accepted: boolean;
  enforceEligible: boolean;
  mode: DesktopManagedPopMode;
  reason: DesktopManagedPopReason;
  status?: 401 | 403 | 503;
};

export type DesktopManagedPopFailure = {
  message: string;
  status: 401 | 403 | 503;
};

export type DesktopManagedFeatureFlagIdentity = FeatureFlagIdentity;

type DesktopManagedPopVerificationInput = {
  keyContext: VerifiedApiKeyContextWithMetadata & {
    clerkUserId?: string | null;
  };
  request: Request;
  now?: Date;
  mode?: DesktopManagedPopMode;
};

export async function resolveDesktopManagedPopMode(
  keyContext: Pick<
    VerifiedApiKeyContextWithMetadata,
    "boundPublicKey" | "gatewayId" | "source" | "userId"
  > & { clerkUserId?: string | null }
): Promise<DesktopManagedPopMode> {
  if (
    keyContext.source !== ApiKeySource.DESKTOP_MANAGED ||
    !(keyContext.boundPublicKey && keyContext.gatewayId)
  ) {
    return "monitor";
  }

  return (await isDesktopManagedPopEnforcementEnabled(keyContext))
    ? "enforce"
    : "monitor";
}

export function isDesktopManagedPopEnforcementEnabled(
  _identity: DesktopManagedFeatureFlagIdentity
): Promise<boolean> {
  return Promise.resolve(false);
}

export function verifyDesktopManagedPop(
  input: DesktopManagedPopVerificationInput
): DesktopManagedPopDecision {
  const mode = input.mode ?? "monitor";
  const { keyContext, request } = input;

  if (keyContext.source !== ApiKeySource.DESKTOP_MANAGED) {
    return logAndReturn(input, {
      accepted: true,
      enforceEligible: false,
      mode,
      reason: "not_applicable",
    });
  }

  if (!(keyContext.boundPublicKey && keyContext.gatewayId)) {
    return logAndReturn(input, {
      accepted: true,
      enforceEligible: false,
      mode,
      reason: "not_applicable",
    });
  }

  const publicKey = createEd25519PublicKey(keyContext.boundPublicKey);
  if (!publicKey) {
    return logAndReturn(input, toDecision(mode, "verifier_unavailable"));
  }

  const headers = readDesktopPopHeaders(request.headers);
  if (!(headers.gatewayId && headers.timestamp && headers.signature)) {
    return logAndReturn(input, toDecision(mode, "missing_headers"));
  }

  const timestampIsMalformed = !TIMESTAMP_SECONDS_PATTERN.test(
    headers.timestamp
  );
  const signatureIsMalformed = !BASE64URL_SIGNATURE_PATTERN.test(
    headers.signature
  );
  if (timestampIsMalformed || signatureIsMalformed) {
    return logAndReturn(input, toDecision(mode, "malformed_headers"));
  }

  const timestampSeconds = Number(headers.timestamp);
  if (!Number.isSafeInteger(timestampSeconds)) {
    return logAndReturn(input, toDecision(mode, "malformed_headers"));
  }

  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (
    Math.abs(nowSeconds - timestampSeconds) > POP_TIMESTAMP_FRESHNESS_SECONDS
  ) {
    return logAndReturn(input, toDecision(mode, "stale_timestamp"));
  }

  if (headers.gatewayId !== keyContext.gatewayId) {
    return logAndReturn(input, toDecision(mode, "gateway_mismatch"));
  }

  const pathname = new URL(request.url).pathname;
  const signature = Buffer.from(headers.signature, "base64url");

  const canonical = [
    request.method.toUpperCase(),
    pathname,
    headers.timestamp,
    headers.gatewayId,
  ].join("\n");

  try {
    const signatureValid = verifySignature(
      null,
      Buffer.from(canonical, "utf8"),
      publicKey,
      signature
    );

    return logAndReturn(
      input,
      signatureValid
        ? {
            accepted: true,
            enforceEligible: true,
            mode,
            reason: "passed",
          }
        : toDecision(mode, "invalid_signature")
    );
  } catch (error) {
    return logAndReturn(
      input,
      toDecision(mode, "verifier_unavailable", parseError(error))
    );
  }
}

export function getDesktopManagedPopFailure(
  decision: DesktopManagedPopDecision
): DesktopManagedPopFailure | null {
  if (decision.accepted || !decision.status) {
    return null;
  }

  if (decision.status === 503) {
    return {
      status: 503,
      message: "Desktop managed PoP verifier unavailable",
    };
  }

  return {
    status: decision.status,
    message: "Desktop managed PoP verification failed",
  };
}

export async function getDesktopManagedPopRequestFailure(input: {
  keyContext: VerifiedApiKeyContextWithMetadata & {
    clerkUserId?: string | null;
  };
  request: Request;
}): Promise<DesktopManagedPopFailure | null> {
  const popDecision = verifyDesktopManagedPop({
    keyContext: input.keyContext,
    mode: await resolveDesktopManagedPopMode(input.keyContext),
    request: input.request,
  });
  return getDesktopManagedPopFailure(popDecision);
}

function toDecision(
  mode: DesktopManagedPopMode,
  reason: Exclude<DesktopManagedPopReason, "passed" | "not_applicable">,
  error?: string
): DesktopManagedPopDecision & { error?: string } {
  const statusByReason = {
    missing_headers: 401,
    malformed_headers: 401,
    stale_timestamp: 403,
    gateway_mismatch: 403,
    invalid_signature: 403,
    verifier_unavailable: 503,
  } as const satisfies Record<
    Exclude<DesktopManagedPopReason, "passed" | "not_applicable">,
    401 | 403 | 503
  >;

  return {
    accepted: mode !== "enforce",
    enforceEligible: true,
    mode,
    reason,
    status: mode === "enforce" ? statusByReason[reason] : undefined,
    ...(error ? { error } : {}),
  };
}

function logAndReturn(
  input: DesktopManagedPopVerificationInput,
  decision: DesktopManagedPopDecision & { error?: string }
): DesktopManagedPopDecision {
  const logPayload = {
    apiKeyId: input.keyContext.apiKeyId,
    userId: input.keyContext.userId,
    organizationId: input.keyContext.organizationId,
    source: input.keyContext.source,
    mode: decision.mode,
    reason: decision.reason,
    accepted: decision.accepted,
    enforceEligible: decision.enforceEligible,
    status: decision.status,
    method: input.request.method.toUpperCase(),
    pathname: safePathname(input.request.url),
    hasGatewayId: Boolean(input.keyContext.gatewayId),
    hasBoundPublicKey: Boolean(input.keyContext.boundPublicKey),
    ...(decision.error ? { error: decision.error } : {}),
  };

  if (decision.reason === "passed" || decision.reason === "not_applicable") {
    log.info("desktop_managed_pop_verification", logPayload);
  } else if (decision.reason === "verifier_unavailable") {
    log.error("desktop_managed_pop_verification", logPayload);
  } else {
    log.warn("desktop_managed_pop_verification", logPayload);
  }

  return decision;
}

function safePathname(url: string): string {
  try {
    return new URL(url).pathname || "/";
  } catch {
    return "unavailable";
  }
}

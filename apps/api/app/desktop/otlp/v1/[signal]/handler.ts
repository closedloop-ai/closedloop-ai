import {
  DesktopClientAttributionHeader,
  parseDesktopClientAttributionHeaders,
} from "@repo/api/src/types/desktop-client-attribution";
import { isUuidV4 } from "@repo/api/src/types/onboarding-analytics";
import { log } from "@repo/observability/log";
import {
  isKeylessTelemetrySignal,
  KEYLESS_TELEMETRY_COLLECTOR_TIMEOUT_MS,
  KEYLESS_TELEMETRY_CONTENT_TYPE,
  KEYLESS_TELEMETRY_MAX_BODY_BYTES,
  KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS,
  KeylessTelemetryRejectionReason,
  KeylessTelemetrySignal,
  keylessTelemetrySignalPath,
} from "@repo/shared-platform/keyless-telemetry";
import {
  buildPosthogProductSignalsExport,
  POSTHOG_AI_OTLP_TRACES_URL,
} from "@repo/shared-platform/otlp/posthog-product-signals";
import { getVercelOidcToken } from "@vercel/oidc";
import type { NextResponse } from "next/server";
import {
  rateLimitedResponse,
  readCappedRequestBytes,
} from "@/app/desktop/route-helpers";
import { env } from "@/env";
import { clientAddressFrom } from "@/lib/client-address";
import {
  FixedWindowRateLimiter,
  fixedWindowRetryAfterSeconds,
} from "@/lib/fixed-window-rate-limiter";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  payloadTooLargeResponse,
  requestBodyTruncationError,
  successResponse,
} from "@/lib/route-utils";
import {
  INSTALL_ID_ADMISSION_MAX_ADDRESSES,
  INSTALL_ID_ADMISSION_MAX_NEW_IDS,
  INSTALL_ID_ADMISSION_WINDOW_MS,
  InstallIdAdmission,
} from "./install-id-admission";

export const DESKTOP_OTLP_EXPORT_MEASURED_EVENT =
  "desktop_otlp_export_measured";

type DesktopOtlpRouteContext = {
  params: Promise<{ signal?: string }>;
};

/**
 * ISS-12211 (ISS-11866 R1a): the desktop's keyless OTLP egress over HTTPS on
 * the API host. ISS-14040 folded in the relay-host Collector's PostHog output:
 * a traces batch goes through what its `traces/posthog` pipeline did, and the
 * GenAI spans left go to PostHog.
 *
 * ISS-14431 (Perrin Upcott, 2026-12-01: "A: API route → relay-host collector →
 * Grafana"): every accepted batch, each signal, also goes to the relay-host
 * Collector unchanged; see {@link forwardToCollector}.
 *
 * The deployment, not the caller, decides whether it serves: with no PostHog
 * token configured it answers 404, which a desktop build since ISS-14040 drops
 * and counts like an unavailable route; an older installed build sends through
 * the relay /telemetry lane instead.
 *
 * The per-IP rate limit and the kill switch are Vercel Firewall rules on the
 * `/desktop/otlp` prefix, so platform-only (example-infrastructure `{stage,prod}/vercel/api`).
 */
export async function handleDesktopOtlpExport(
  request: Request,
  context: DesktopOtlpRouteContext
): Promise<Response> {
  const { signal } = await context.params;
  const token = env.DESKTOP_OTLP_POSTHOG_TOKEN;
  const deploymentEnvironmentName = env.DESKTOP_OTLP_DEPLOYMENT_ENVIRONMENT;
  if (
    !(token && deploymentEnvironmentName && isKeylessTelemetrySignal(signal))
  ) {
    return notFoundResponse("Route");
  }
  if (request.headers.get("content-type") !== KEYLESS_TELEMETRY_CONTENT_TYPE) {
    return reject(KeylessTelemetryRejectionReason.InvalidContentType);
  }
  const { installationId } = parseDesktopClientAttributionHeaders(
    request.headers
  );
  if (!installationId) {
    return reject(KeylessTelemetryRejectionReason.InvalidRequest);
  }
  if (!desktopOtlpInstallBudget.attempt(installationId, Date.now())) {
    return rateLimitedResponse(
      KeylessTelemetryRejectionReason.RateLimited,
      fixedWindowRetryAfterSeconds(DESKTOP_OTLP_INSTALL_BUDGET_WINDOW_MS)
    );
  }

  let read: Awaited<ReturnType<typeof readCappedRequestBytes>>;
  try {
    read = await readCappedRequestBytes(
      request,
      KEYLESS_TELEMETRY_MAX_BODY_BYTES
    );
  } catch (error) {
    return errorResponse("Failed to read request body", error);
  }
  if (!read.ok) {
    return payloadTooLargeResponse("Request body too large", {
      code: KeylessTelemetryRejectionReason.PayloadTooLarge,
    });
  }
  const truncationError = requestBodyTruncationError(request, read.bytesRead);
  if (truncationError !== null) {
    return errorResponse("Failed to read request body", truncationError);
  }
  log.info(DESKTOP_OTLP_EXPORT_MEASURED_EVENT, {
    signal,
    wireBytes: read.bytesRead,
  });

  const collectorForward = forwardToCollector(signal, read.value, {
    installationId,
    clientAddress: clientAddressFrom(request.headers) ?? UNKNOWN_CLIENT_ADDRESS,
  });
  if (signal !== KeylessTelemetrySignal.Traces) {
    await collectorForward;
    return successResponse({ accepted: true });
  }
  const [response] = await Promise.all([
    forwardProductSignalsToPosthog(read.value, {
      token,
      deploymentEnvironmentName,
    }),
    collectorForward,
  ]);
  return response;
}

async function forwardProductSignalsToPosthog(
  body: Buffer,
  config: { token: string; deploymentEnvironmentName: string }
): Promise<Response> {
  let productSignals: Uint8Array | null;
  try {
    productSignals = buildPosthogProductSignalsExport(body, {
      deploymentEnvironmentName: config.deploymentEnvironmentName,
    });
  } catch (error) {
    log.warn("desktop otlp: trace export did not decode", {
      error: error instanceof Error ? error.message : String(error),
    });
    return reject(KeylessTelemetryRejectionReason.OtlpRejected);
  }
  if (productSignals === null) {
    return successResponse({ accepted: true });
  }

  let response: Response;
  try {
    response = await fetch(POSTHOG_AI_OTLP_TRACES_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.token}`,
        "content-type": KEYLESS_TELEMETRY_CONTENT_TYPE,
      },
      body: new Uint8Array(productSignals),
      signal: AbortSignal.timeout(KEYLESS_TELEMETRY_COLLECTOR_TIMEOUT_MS),
    });
  } catch (error) {
    return posthogUnavailable(error);
  }
  await response.body?.cancel().catch(() => undefined);
  if (response.ok) {
    return successResponse({ accepted: true });
  }
  if (POSTHOG_PAYLOAD_REFUSAL_STATUSES.has(response.status)) {
    log.warn("desktop otlp: PostHog rejected payload", {
      status: response.status,
    });
    return reject(KeylessTelemetryRejectionReason.OtlpRejected);
  }
  if (POSTHOG_TOKEN_REFUSAL_STATUSES.has(response.status)) {
    log.error(DESKTOP_OTLP_POSTHOG_TOKEN_REFUSED_EVENT, {
      status: response.status,
    });
  }
  return posthogUnavailable(new Error(`PostHog answered ${response.status}`));
}

function reject(reason: KeylessTelemetryRejectionReason): NextResponse {
  return badRequestResponse("Invalid OTLP export", { code: reason });
}

function posthogUnavailable(error: unknown): NextResponse {
  const response = errorResponse("Failed to forward OTLP export", error, 503, {
    code: KeylessTelemetryRejectionReason.CollectorUnavailable,
  });
  response.headers.set(
    "Retry-After",
    String(KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS)
  );
  return response;
}

export const DESKTOP_OTLP_INSTALL_BUDGET_PER_WINDOW = 47;
export const DESKTOP_OTLP_INSTALL_BUDGET_WINDOW_MS = 60_000;

export const desktopOtlpInstallBudget = new FixedWindowRateLimiter({
  maxRequests: DESKTOP_OTLP_INSTALL_BUDGET_PER_WINDOW,
  windowMs: DESKTOP_OTLP_INSTALL_BUDGET_WINDOW_MS,
});

const POSTHOG_PAYLOAD_REFUSAL_STATUSES: ReadonlySet<number> = new Set([
  400, 413, 415,
]);

const POSTHOG_TOKEN_REFUSAL_STATUSES: ReadonlySet<number> = new Set([401, 403]);

export const DESKTOP_OTLP_POSTHOG_TOKEN_REFUSED_EVENT =
  "desktop_otlp_posthog_token_refused";

/**
 * ISS-14431: send the batch byte for byte to the relay-host Collector, which
 * owns the key allow-list, tail sampling and the Grafana export (DOC-39 §6),
 * through the relay ALB's ingress, which checks this deployment's Vercel OIDC
 * token. The install id rides along as its attribution header: the Collector
 * makes it the metrics' `service.instance.id` (Perrin Upcott, 2026-12-01: use
 * the existing installationId as the per-install metric instance label), and a
 * span carrying it never enters the Collector's PostHog pipeline, because this
 * route serves that leg itself ({@link forwardProductSignalsToPosthog}).
 *
 * Only an install id in the form the desktop emits goes on: a UUID v4, the
 * predicate its node_uuid store keeps. The attribution header schema admits any
 * UUID, and this id becomes a metric label, so a batch carrying another one is
 * answered as today, PostHog leg included, and not sent here at all: without
 * the header its spans would also enter the Collector's PostHog pipeline. This
 * bounds the label's form, not how many ids an unauthenticated caller can
 * mint. The count is bounded per client address by
 * {@link desktopOtlpInstallIdAdmission} (Perrin Upcott, 2026-12-01: "Per-IP
 * new-id rate limit"): past its cap a new id is not forwarded either. Grafana's
 * desktop-series alert (3,000) stays the backstop.
 *
 * Best-effort, and never the client's answer: whatever the Collector does, the
 * desktop gets what it gets today, so a Collector outage never puts an install
 * into cooldown or holds back the PostHog leg. Bounded by the same deadline as
 * the PostHog forward, and run beside it.
 */
async function forwardToCollector(
  signal: KeylessTelemetrySignal,
  body: Buffer,
  caller: { installationId: string; clientAddress: string }
): Promise<void> {
  const { installationId, clientAddress } = caller;
  const collectorUrl = env.DESKTOP_OTLP_COLLECTOR_URL;
  const audience = env.DESKTOP_OTLP_COLLECTOR_OIDC_AUDIENCE;
  if (!(collectorUrl && audience && isUuidV4(installationId))) {
    return;
  }
  if (
    !desktopOtlpInstallIdAdmission.admit(
      clientAddress,
      installationId,
      Date.now()
    )
  ) {
    if (desktopOtlpInstallIdAdmission.claimRefusalNotice(clientAddress)) {
      log.warn(DESKTOP_OTLP_INSTALL_ID_REFUSED_EVENT, {
        maxNewIds: INSTALL_ID_ADMISSION_MAX_NEW_IDS,
        windowMs: INSTALL_ID_ADMISSION_WINDOW_MS,
      });
    }
    return;
  }
  const timeout = AbortSignal.timeout(KEYLESS_TELEMETRY_COLLECTOR_TIMEOUT_MS);
  try {
    // The token exchange takes no signal, so it shares the deadline by race.
    const token = await Promise.race([
      getVercelOidcToken({ audience }),
      new Promise<never>((_, rejectToken) =>
        timeout.addEventListener("abort", () => rejectToken(timeout.reason), {
          once: true,
        })
      ),
    ]);
    const response = await fetch(
      new URL(keylessTelemetrySignalPath(signal), collectorUrl),
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": KEYLESS_TELEMETRY_CONTENT_TYPE,
          [DesktopClientAttributionHeader.InstallationId]: installationId,
        },
        body: new Uint8Array(body),
        signal: timeout,
      }
    );
    await response.body?.cancel().catch(() => undefined);
    if (!response.ok) {
      log.warn(DESKTOP_OTLP_COLLECTOR_FORWARD_FAILED_EVENT, {
        signal,
        status: response.status,
      });
    }
  } catch (error) {
    log.warn(DESKTOP_OTLP_COLLECTOR_FORWARD_FAILED_EVENT, {
      signal,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export const DESKTOP_OTLP_COLLECTOR_FORWARD_FAILED_EVENT =
  "desktop_otlp_collector_forward_failed";

export const DESKTOP_OTLP_INSTALL_ID_REFUSED_EVENT =
  "desktop_otlp_install_id_refused";

export const desktopOtlpInstallIdAdmission = new InstallIdAdmission({
  maxAddresses: INSTALL_ID_ADMISSION_MAX_ADDRESSES,
  maxNewIds: INSTALL_ID_ADMISSION_MAX_NEW_IDS,
  windowMs: INSTALL_ID_ADMISSION_WINDOW_MS,
});

/** One shared key for requests that carry no forwarding header at all. */
const UNKNOWN_CLIENT_ADDRESS = "unknown";

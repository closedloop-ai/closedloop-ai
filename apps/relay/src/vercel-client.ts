import {
  DESKTOP_POP_HEADER_NAMES,
  type DesktopPopHeaderName,
} from "@repo/api/src/types/api-key";
import {
  DESKTOP_HELLO_ACK_SOCKET_EVENT,
  type DesktopHelloAckMintingOrigin,
  toMintingApiOrigin,
} from "@repo/api/src/types/compute-target";
import { log } from "@repo/observability/log";
import { redactSensitiveText } from "@repo/observability/redact";
import { redactGatewaySessionId } from "@repo/observability/redact-correlation";
import { ErrorClass } from "@repo/observability/telemetry/schema";
import { INTERNAL_API_SECRET, VERCEL_API_URL } from "./relay-env.js";

export type DesktopPopHeaders = Partial<Record<DesktopPopHeaderName, string>>;

function toDesktopPopHeaders(value: unknown): DesktopPopHeaders | undefined {
  if (!(typeof value === "object" && value !== null)) {
    return undefined;
  }

  const result: DesktopPopHeaders = {};
  for (const headerName of DESKTOP_POP_HEADER_NAMES) {
    const headerValue = (value as Record<string, unknown>)[headerName];
    if (typeof headerValue === "string" && headerValue.trim().length > 0) {
      result[headerName] = headerValue;
    }
  }

  return result;
}

const VERCEL_CALL_TIMEOUT_MS = 10_000;

async function callVercel<T = Record<string, unknown>>(
  path: string,
  body: unknown,
  extraHeaders?: DesktopPopHeaders
): Promise<{
  ok: boolean;
  status: number;
  data: T | null;
  responseUrl: string;
  contentType: string | null;
  rawBody: string;
}> {
  const response = await fetchVercel(`${VERCEL_API_URL}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-internal-secret": INTERNAL_API_SECRET as string,
      ...(extraHeaders ?? {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(VERCEL_CALL_TIMEOUT_MS),
  });
  const rawBody = await response.text();
  let data: T | null = null;

  try {
    data = JSON.parse(rawBody) as T;
  } catch {
    data = null;
  }

  return {
    ok: response.ok,
    status: response.status,
    data,
    responseUrl: response.url,
    contentType: response.headers.get("content-type"),
    rawBody,
  };
}

async function validateApiKeyViaApi(
  apiKey: string,
  desktopPopHeaders?: DesktopPopHeaders
): Promise<{
  ok: boolean;
  context?: { organizationId: string; userId: string; clerkUserId?: string };
}> {
  log.info("validateApiKeyViaApi: calling API", {
    hasApiKey: Boolean(apiKey),
    url: `${VERCEL_API_URL}/internal/api-keys/verify`,
    hasDesktopPopHeaders:
      Object.keys(desktopPopHeaders ?? {}).length ===
      DESKTOP_POP_HEADER_NAMES.length,
  });

  const { ok, data, status, responseUrl, contentType, rawBody } =
    await callVercel(
      "/internal/api-keys/verify",
      {
        key: apiKey,
        desktopPopRequired: true,
      },
      desktopPopHeaders
    );

  log.info("validateApiKeyViaApi: API response", {
    ok,
    status,
    contentType,
    responseUrl,
    hasData: data !== null,
  });

  if (!(ok && data)) {
    log.error("validateApiKeyViaApi: verification failed - bad response", {
      status,
      responseUrl,
      contentType,
      responseLength: rawBody.length,
      errorClass: ErrorClass.Connection,
    });
    return { ok: false };
  }

  const payload = data.data;
  if (
    data.success !== true ||
    typeof payload !== "object" ||
    payload === null ||
    typeof (payload as Record<string, unknown>).organizationId !== "string" ||
    typeof (payload as Record<string, unknown>).userId !== "string"
  ) {
    log.warn("validateApiKeyViaApi: payload shape mismatch", {
      success: data.success,
      payloadType: typeof payload,
      payloadKeys:
        typeof payload === "object" && payload !== null
          ? Object.keys(payload)
          : [],
      hasOrgId:
        typeof payload === "object" &&
        payload !== null &&
        typeof (payload as Record<string, unknown>).organizationId === "string",
      hasUserId:
        typeof payload === "object" &&
        payload !== null &&
        typeof (payload as Record<string, unknown>).userId === "string",
      errorClass: ErrorClass.Connection,
    });
    return { ok: false };
  }

  const scopes = (payload as Record<string, unknown>).scopes;
  if (!(Array.isArray(scopes) && scopes.includes("write"))) {
    log.warn("validateApiKeyViaApi: missing write scope", {
      scopes,
      errorClass: ErrorClass.Connection,
    });
    return { ok: false };
  }

  log.info("validateApiKeyViaApi: success", {
    organizationId: (payload as Record<string, unknown>)
      .organizationId as string,
  });

  const clerkUserId =
    typeof (payload as Record<string, unknown>).clerkUserId === "string"
      ? ((payload as Record<string, unknown>).clerkUserId as string)
      : undefined;

  return {
    ok: true,
    context: {
      organizationId: (payload as Record<string, unknown>)
        .organizationId as string,
      userId: (payload as Record<string, unknown>).userId as string,
      ...(clerkUserId ? { clerkUserId } : {}),
    },
  };
}

export async function forwardSocketEvent(
  event: string,
  payload: unknown,
  auth?: { organizationId: string; userId: string; clerkUserId?: string },
  targetId?: string,
  gatewaySessionId?: string
): Promise<ForwardSocketEventResult> {
  if (event === "_relay.validate") {
    const apiKey =
      typeof payload === "object" &&
      payload !== null &&
      typeof (payload as Record<string, unknown>).apiKey === "string"
        ? ((payload as Record<string, unknown>).apiKey as string)
        : null;
    const desktopPopHeaders =
      typeof payload === "object" && payload !== null
        ? toDesktopPopHeaders(
            (payload as Record<string, unknown>).desktopPopHeaders
          )
        : undefined;

    if (!apiKey) {
      return { emit: [], disconnect: true };
    }

    const result = await validateApiKeyViaApi(apiKey, desktopPopHeaders);
    if (!(result.ok && result.context)) {
      return { emit: [], disconnect: true };
    }

    return {
      emit: [
        {
          event: "_relay.auth",
          payload: result.context,
        },
      ],
    };
  }

  const { ok, data, status, responseUrl, contentType, rawBody } =
    await callVercel("/internal/relay/socket-event", {
      event,
      payload,
      auth,
      targetId,
      gatewaySessionId,
    });
  if (!(ok && data)) {
    log.error("Vercel socket-event call failed", {
      event,
      targetId,
      gatewaySessionIdHash: redactGatewaySessionId(gatewaySessionId),
      status,
      responseUrl,
      contentType,
      responseLength: rawBody.length,
      errorClass: ErrorClass.Protocol,
    });
    return { emit: [], forwardFailed: true };
  }
  const result = data as Record<string, unknown>;
  if (!Array.isArray(result.emit)) {
    log.error("forwardSocketEvent: expected data.emit to be an array", {
      event,
      targetId,
      gatewaySessionIdHash: redactGatewaySessionId(gatewaySessionId),
      emit: result.emit,
      errorClass: ErrorClass.Protocol,
    });
    return { emit: [], forwardFailed: true };
  }

  const { forwardFailed, ...forwarded } = result;
  return statingMintingOrigin(
    forwarded as ForwardSocketEventResult,
    responseUrl
  );
}

function statingMintingOrigin(
  result: ForwardSocketEventResult,
  responseUrl: string
): ForwardSocketEventResult {
  const mintingApiOrigin =
    toMintingApiOrigin(responseUrl) ?? toMintingApiOrigin(VERCEL_API_URL);
  if (!mintingApiOrigin) {
    return result;
  }
  const stated: DesktopHelloAckMintingOrigin = { mintingApiOrigin };
  return {
    ...result,
    emit: result.emit.map((instruction) =>
      instruction.event === DESKTOP_HELLO_ACK_SOCKET_EVENT &&
      typeof instruction.payload === "object" &&
      instruction.payload !== null
        ? { ...instruction, payload: { ...instruction.payload, ...stated } }
        : instruction
    ),
  };
}

export type ForwardSocketEventResult = {
  targetId?: string;
  gatewaySessionId?: string;
  helloGatewayId?: string;
  emit: Array<{ event: string; payload: unknown }>;
  disconnect?: boolean;
  forwardFailed?: true;
};

/**
 * `fetch` to the Vercel API with any credential scrubbed out of a transport
 * rejection before it escapes this module.
 *
 * This client is the one place that holds a raw `sk_live_` API key —
 * `_relay.validate` posts one on every socket handshake — and a transport
 * failure can quote the request that carried it. The relay's auth catch logs
 * that rejection under `error` (`index.ts`), so the credential is scrubbed at
 * the boundary that holds it rather than left to the structured log's own
 * redaction, which by its own contract (`@repo/observability/redact`) never
 * reaches the human-readable local console line. Scrubbing in place keeps the
 * rejection's type, `cause`, and identity intact for every caller that
 * inspects it.
 *
 * `await` rather than `.catch()`: the relay's socket harnesses stub `fetch` with
 * a plain response-shaped object, which `await` resolves and `.catch` does not
 * exist on.
 */
async function fetchVercel(
  url: string,
  init: Parameters<typeof fetch>[1]
): ReturnType<typeof fetch> {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (error instanceof Error) {
      error.message = redactSensitiveText(error.message);
      if (typeof error.stack === "string") {
        error.stack = redactSensitiveText(error.stack);
      }
    }
    throw error;
  }
}

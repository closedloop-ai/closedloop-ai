import { createStsCallerIdentitySigner } from "@repo/http-service/sts-caller-identity";
import { log } from "@repo/observability/log";
import { isRealtimeOnlyOidcAudience } from "@repo/realtime-contract/internal";
import { StsCallerHeader } from "@repo/realtime-contract/sts-caller";
import {
  LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS,
  REALTIME_TOKEN_KMS_ALGORITHM,
  type RealtimeTokenLocalKey,
} from "@repo/realtime-contract/token";
import { getVercelOidcToken } from "@vercel/oidc";
import { SignJWT } from "jose";

export type InternalServiceConfig =
  | {
      url: string;
      oidcAudience: string;
    }
  | {
      url: string;
      sts: { audience: string; region: string };
    }
  | {
      url: string;
      local: { privateKey: RealtimeTokenLocalKey; audience: string };
    };

export function parseInternalServiceConfig(env: {
  internalUrl: string | undefined;
  oidcAudience: string | undefined;
  sts?: { audience: string; region: string | undefined };
  localPrivateKey?: RealtimeTokenLocalKey;
}): InternalServiceConfig | undefined {
  const url = env.internalUrl?.trim();
  if (!(url && URL.canParse(url))) {
    return undefined;
  }
  const region = env.sts?.region?.trim();
  if (env.sts !== undefined && region) {
    return { url, sts: { audience: env.sts.audience, region } };
  }
  const audience = env.oidcAudience?.trim();
  if (!(audience && isRealtimeOnlyOidcAudience(audience))) {
    return undefined;
  }
  if (env.localPrivateKey !== undefined) {
    return { url, local: { privateKey: env.localPrivateKey, audience } };
  }
  return { url, oidcAudience: audience };
}

export const InternalCallFailure = {
  NotConfigured: "not_configured",
  Invalid: "invalid",
  Rejected: "rejected",
  Unreachable: "unreachable",
  TokenUnavailable: "token_unavailable",
} as const;
export type InternalCallFailure =
  (typeof InternalCallFailure)[keyof typeof InternalCallFailure];

export type InternalCallFailed = {
  ok: false;
  failure: InternalCallFailure;
  status?: number;
  body?: unknown;
};

export type InternalCallResponse =
  | { ok: true; status: number; body: unknown }
  | InternalCallFailed;

export type InternalCallMethod = "GET" | "POST" | "DELETE";

export type InternalCallRequest = {
  method: InternalCallMethod;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  timeoutMs: number;
};

export type InternalCallLog = { event: string; message: string };

export type InternalServiceCallerOptions = {
  config: InternalServiceConfig | undefined;
  fetch?: typeof fetch;
  events: { failed: InternalCallLog; notConfigured: InternalCallLog };
  accept?: (status: number) => boolean;
};

export type InternalServiceCaller = {
  call(request: InternalCallRequest): Promise<InternalCallResponse>;
  fail(
    path: string,
    failure: InternalCallFailure,
    status?: number
  ): InternalCallFailed;
};

export function createInternalServiceCaller(
  options: InternalServiceCallerOptions
): InternalServiceCaller {
  const { config, events } = options;
  const fetchImpl = options.fetch ?? fetch;
  const accept = options.accept ?? isSuccessStatus;
  const credentials = config === undefined ? undefined : credentialFor(config);
  let reportedUnconfigured = false;

  const failed = (
    path: string,
    failure: InternalCallFailure,
    status?: number,
    error?: unknown,
    body?: unknown
  ): InternalCallFailed => {
    log.error(events.failed.message, {
      event: events.failed.event,
      path,
      failure,
      httpStatus: status,
      cause: error instanceof Error ? error.name : undefined,
    });
    const result: InternalCallFailed = { ok: false, failure };
    if (status !== undefined) {
      result.status = status;
    }
    if (body !== undefined) {
      result.body = body;
    }
    return result;
  };

  const call = async (
    request: InternalCallRequest
  ): Promise<InternalCallResponse> => {
    const { path } = request;
    if (credentials === undefined) {
      if (!reportedUnconfigured) {
        reportedUnconfigured = true;
        log.warn(events.notConfigured.message, {
          event: events.notConfigured.event,
        });
      }
      return { ok: false, failure: InternalCallFailure.NotConfigured };
    }
    const signal = AbortSignal.timeout(request.timeoutMs);
    let headers: Record<string, string>;
    try {
      headers = await requestHeaders(
        credentials,
        signal,
        request.body !== undefined
      );
    } catch (error) {
      return failed(
        path,
        InternalCallFailure.TokenUnavailable,
        undefined,
        error
      );
    }
    let status: number;
    let body: unknown;
    try {
      const response = await fetchImpl(
        internalUrl(credentials.url, path, request.query),
        {
          method: request.method,
          headers,
          ...(request.body === undefined
            ? {}
            : { body: JSON.stringify(request.body) }),
          signal,
        }
      );
      status = response.status;
      body = await readBody(response);
    } catch (error) {
      return failed(path, InternalCallFailure.Unreachable, undefined, error);
    }
    if (accept(status)) {
      return { ok: true, status, body };
    }
    return failed(path, InternalCallFailure.Rejected, status, undefined, body);
  };

  return {
    call,
    fail: (path, failure, status) => failed(path, failure, status),
  };
}

async function readBody(response: Response): Promise<unknown> {
  if (!JSON_CONTENT_TYPE.test(response.headers.get("content-type") ?? "")) {
    response.body?.cancel().catch(() => undefined);
    return;
  }
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return;
  }
}

function internalUrl(
  base: string,
  path: string,
  query: Record<string, string> | undefined
): URL {
  const url = new URL(base);
  url.pathname = `${url.pathname.replace(TRAILING_SLASHES, "")}${path}`;
  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.set(key, value);
  }
  return url;
}

function isSuccessStatus(status: number): boolean {
  return status >= HTTP_OK_MIN && status <= HTTP_OK_MAX;
}

type CallCredentials = {
  url: string;
  headers: () => Promise<Record<string, string>>;
};

function credentialFor(config: InternalServiceConfig): CallCredentials {
  if ("sts" in config) {
    const sign = createStsCallerIdentitySigner({ region: config.sts.region });
    const signed = { [StsCallerHeader.Audience]: config.sts.audience };
    return { url: config.url, headers: () => sign(signed) };
  }
  if ("local" in config) {
    const { privateKey, audience } = config.local;
    return {
      url: config.url,
      headers: async () => {
        const issuedAt = Math.floor(Date.now() / MS_PER_SECOND);
        const token = await new SignJWT()
          .setProtectedHeader({
            alg: REALTIME_TOKEN_KMS_ALGORITHM,
            kid: privateKey.kid,
          })
          .setAudience(audience)
          .setIssuedAt(issuedAt)
          .setExpirationTime(issuedAt + LOCAL_INTERNAL_TOKEN_MAX_AGE_SECONDS)
          .sign(privateKey.privateKey);
        return { authorization: `Bearer ${token}` };
      },
    };
  }
  const audience = config.oidcAudience;
  return {
    url: config.url,
    headers: async () => ({
      authorization: `Bearer ${await getVercelOidcToken({ audience })}`,
    }),
  };
}

async function requestHeaders(
  credentials: CallCredentials,
  signal: AbortSignal,
  hasBody: boolean
): Promise<Record<string, string>> {
  const headers = await untilAborted(credentials.headers(), signal);
  return hasBody ? { "content-type": "application/json", ...headers } : headers;
}

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

const TRAILING_SLASHES = /\/+$/;
const JSON_CONTENT_TYPE = /^application\/(?:[\w.+-]+\+)?json\b/i;
const HTTP_OK_MIN = 200;
const HTTP_OK_MAX = 299;
const MS_PER_SECOND = 1000;

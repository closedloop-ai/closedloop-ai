import type { DesktopPopSigner } from "../auth/desktop-pop.js";
import { asRecord, stringField } from "../util/api-response-utils.js";

const EXCHANGE_PATH = "/desktop/session/exchange";
const REFRESH_PATH = "/desktop/session/refresh";
const REVOKE_PATH = "/desktop/session/revoke";

const REQUEST_TIMEOUT_MS = 10_000;

export type DesktopSessionTokens = {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  userId: string;
  organizationId: string;
};

export const DesktopSessionRequestError = {
  PopUnavailable: "pop_unavailable",
  PopRejected: "pop_rejected",
  AlreadyUsed: "already_used",
  OrgRequired: "org_required",
  Invalid: "invalid",
  BadRequest: "bad_request",
  Unavailable: "unavailable",
  Network: "network",
} as const;

export type DesktopSessionRequestError =
  (typeof DesktopSessionRequestError)[keyof typeof DesktopSessionRequestError];

export type DesktopSessionResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: DesktopSessionRequestError; retryable: boolean };

export type RefreshDesktopSessionInput = {
  apiOrigin: string;
  refreshToken: string;
  popSigner: DesktopPopSigner;
  fetchImpl?: typeof fetch;
};

export type RevokeDesktopSessionInput = RefreshDesktopSessionInput;

export type ExchangeDesktopSessionInput = {
  apiOrigin: string;
  deviceSessionId: string;
  deviceSessionSecret: string;
  popSigner: DesktopPopSigner;
  fetchImpl?: typeof fetch;
};

export function exchangeDesktopSession(
  input: ExchangeDesktopSessionInput
): Promise<DesktopSessionResult<DesktopSessionTokens>> {
  return postSignedDesktopSession({
    apiOrigin: input.apiOrigin,
    path: EXCHANGE_PATH,
    body: {
      deviceSessionId: input.deviceSessionId,
      deviceSessionSecret: input.deviceSessionSecret,
    },
    popSigner: input.popSigner,
    fetchImpl: input.fetchImpl,
    parse: parseSessionTokens,
  });
}

export function refreshDesktopSession(
  input: RefreshDesktopSessionInput
): Promise<DesktopSessionResult<DesktopSessionTokens>> {
  return postSignedDesktopSession({
    apiOrigin: input.apiOrigin,
    path: REFRESH_PATH,
    body: { refreshToken: input.refreshToken },
    popSigner: input.popSigner,
    fetchImpl: input.fetchImpl,
    parse: parseSessionTokens,
  });
}

export function revokeDesktopSession(
  input: RevokeDesktopSessionInput
): Promise<DesktopSessionResult<true>> {
  return postSignedDesktopSession({
    apiOrigin: input.apiOrigin,
    path: REVOKE_PATH,
    body: { refreshToken: input.refreshToken },
    popSigner: input.popSigner,
    fetchImpl: input.fetchImpl,
    parse: () => true,
  });
}

type PostSignedDesktopSessionInput<T> = {
  apiOrigin: string;
  path: string;
  body: Record<string, unknown>;
  popSigner: DesktopPopSigner;
  fetchImpl?: typeof fetch;
  parse: (body: unknown) => T | null;
};

export async function postSignedDesktopSession<T>(
  input: PostSignedDesktopSessionInput<T>
): Promise<DesktopSessionResult<T>> {
  let url: URL;
  try {
    url = new URL(input.path, input.apiOrigin);
  } catch {
    return { ok: false, error: "network", retryable: false };
  }

  let popHeaders: Awaited<ReturnType<DesktopPopSigner>>;
  try {
    popHeaders = await input.popSigner({
      method: "POST",
      pathname: url.pathname,
    });
  } catch {
    popHeaders = null;
  }
  if (!popHeaders) {
    return { ok: false, error: "pop_unavailable", retryable: false };
  }

  const fetchFn = input.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...popHeaders,
      },
      body: JSON.stringify(input.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, error: "network", retryable: true };
  }

  let parsedBody: unknown = null;
  try {
    parsedBody = await response.json();
  } catch {
    parsedBody = null;
  }

  if (!response.ok) {
    return {
      ok: false,
      ...mapDesktopSessionErrorResponse(response.status, parsedBody),
    };
  }

  const value = input.parse(parsedBody);
  if (value === null) {
    return { ok: false, error: "invalid", retryable: false };
  }
  return { ok: true, value };
}

export function mapDesktopSessionErrorResponse(
  status: number,
  body: unknown
): { error: DesktopSessionRequestError; retryable: boolean } {
  const record = asRecord(body);
  const contractRetryable =
    typeof record.retryable === "boolean" ? record.retryable : undefined;

  switch (status) {
    case 403:
      return { error: "pop_rejected", retryable: contractRetryable ?? false };
    case 409:
      return { error: "already_used", retryable: contractRetryable ?? false };
    case 400:
      return mapBadRequest(record, contractRetryable);
    case 401:
      return { error: "invalid", retryable: contractRetryable ?? false };
    case 408:
    case 429:
    case 503:
      return { error: "unavailable", retryable: contractRetryable ?? true };
    default:
      return {
        error: "unavailable",
        retryable: contractRetryable ?? status >= 500,
      };
  }
}

function mapBadRequest(
  record: Record<string, unknown>,
  contractRetryable: boolean | undefined
): { error: DesktopSessionRequestError; retryable: boolean } {
  if (record.code === "DESKTOP_SESSION_ORG_REQUIRED") {
    return { error: "org_required", retryable: contractRetryable ?? false };
  }
  return { error: "bad_request", retryable: contractRetryable ?? false };
}

export function parseSessionTokens(body: unknown): DesktopSessionTokens | null {
  const record = asRecord(body);
  const tokens: DesktopSessionTokens = {
    accessToken: stringField(record.accessToken),
    accessTokenExpiresAt: stringField(record.accessTokenExpiresAt),
    refreshToken: stringField(record.refreshToken),
    refreshTokenExpiresAt: stringField(record.refreshTokenExpiresAt),
    userId: stringField(record.userId),
    organizationId: stringField(record.organizationId),
  };
  const complete = Object.values(tokens).every((value) => value.length > 0);
  return complete ? tokens : null;
}

import { unwrapApiResultData } from "../util/api-response-utils.js";
import { desktopClientAttributionHeaders } from "../util/desktop-client-attribution-provider.js";
import type { DesktopPopSigner } from "./desktop-pop.js";

const PROVISION_PATH = "/desktop/managed-key/provision";
const REQUEST_TIMEOUT_MS = 10_000;

export type ProvisionManagedKeyOptions = {
  apiOrigin: string;
  gatewayId: string;
  gatewayPublicKeyPem: string;
  accessToken: string;
  popSigner: DesktopPopSigner;
  fetchImpl?: typeof fetch;
};

export type ProvisionManagedKeyResult =
  | { kind: "provisioned"; apiKey: string }
  | { kind: "pop_unavailable" }
  | { kind: "failed"; statusCode?: number; retryable: boolean; error: string };

export async function provisionManagedKey(
  options: ProvisionManagedKeyOptions
): Promise<ProvisionManagedKeyResult> {
  const gatewayPublicKeyPem = options.gatewayPublicKeyPem.trim();
  const gatewayId = options.gatewayId.trim();
  const accessToken = options.accessToken.trim();
  if (!(gatewayPublicKeyPem && gatewayId && accessToken)) {
    return {
      kind: "failed",
      retryable: false,
      error:
        "managed key provisioning requires gatewayId, gatewayPublicKeyPem, and a session access token",
    };
  }

  let url: URL;
  try {
    url = new URL(PROVISION_PATH, options.apiOrigin);
  } catch {
    return { kind: "failed", retryable: false, error: "invalid apiOrigin" };
  }

  let popHeaders: Awaited<ReturnType<DesktopPopSigner>>;
  try {
    popHeaders = await options.popSigner({
      method: "POST",
      pathname: url.pathname,
    });
  } catch {
    popHeaders = null;
  }
  if (!popHeaders) {
    return { kind: "pop_unavailable" };
  }

  const fetchFn = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(url.toString(), {
      method: "POST",
      headers: {
        ...desktopClientAttributionHeaders(),
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
        ...popHeaders,
      },
      body: JSON.stringify({ gatewayId, gatewayPublicKeyPem }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return {
      kind: "failed",
      statusCode: 502,
      retryable: true,
      error: "managed key provisioning request failed",
    };
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    return {
      kind: "failed",
      statusCode: response.status,
      retryable:
        response.status === 409 ||
        response.status === 502 ||
        response.status === 503,
      error:
        extractErrorMessage(body) ??
        `managed key provisioning failed (${response.status})`,
    };
  }

  const apiKey = extractApiKey(body);
  if (!apiKey) {
    return {
      kind: "failed",
      statusCode: response.status,
      retryable: false,
      error: "managed key provisioning response missing apiKey",
    };
  }
  return { kind: "provisioned", apiKey };
}

function extractApiKey(body: unknown): string | null {
  const payload = unwrapApiResultData(body);
  const value = payload.apiKey;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function extractErrorMessage(body: unknown): string | null {
  if (typeof body === "object" && body !== null && "error" in body) {
    const value = (body as { error: unknown }).error;
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

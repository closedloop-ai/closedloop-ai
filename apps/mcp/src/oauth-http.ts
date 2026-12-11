import type { ServerResponse } from "node:http";

export const OAUTH_NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
};

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>
): void {
  res.writeHead(status, {
    "Content-Type": "application/json",
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

export function sendTemporarilyUnavailable(
  res: ServerResponse,
  description: string,
  retryAfterSeconds?: number
): void {
  sendJson(
    res,
    503,
    { error: "temporarily_unavailable", error_description: description },
    retryAfterSeconds === undefined
      ? undefined
      : { "Retry-After": String(retryAfterSeconds) }
  );
}

export function sendOAuthJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>
): void {
  sendJson(res, status, body, {
    ...OAUTH_NO_STORE_HEADERS,
    ...extraHeaders,
  });
}

export function redirectWithParams(
  res: ServerResponse,
  redirectUri: string,
  params: Record<string, string | undefined>
): void {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }
  res.writeHead(302, { Location: url.toString() });
  res.end();
}

export type OAuthTokenBody = Record<string, string>;

export function parseFormUrlEncoded(body: string): Record<string, string> {
  const params = new URLSearchParams(body);
  return Object.fromEntries(params.entries());
}

export function normalizeOAuthTokenBody(input: unknown): OAuthTokenBody | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null;
  }
  const result: OAuthTokenBody = {};
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === "string") {
      result[key] = value;
    }
  }
  return result;
}

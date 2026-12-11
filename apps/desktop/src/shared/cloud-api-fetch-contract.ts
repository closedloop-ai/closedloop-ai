export const CLOUD_API_FETCH_CHANNEL = "desktop:cloud-api-fetch";

export const DESKTOP_CLOUD_API_PLACEHOLDER_ORIGIN =
  "https://cloud-api.desktop.invalid";

export const DESKTOP_AUTH_TOKEN_SENTINEL = "desktop-session-token-held-in-main";

export const CLOUD_API_FETCH_MAX_TIMEOUT_MS = 5 * 60_000;

export type CloudApiFetchRequest = {
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
};

export type CloudApiFetchResult =
  | {
      kind: "response";
      status: number;
      statusText: string;
      headers: [string, string][];
      bodyText: string;
    }
  | {
      kind: "network-error";
      message: string;
      reason?: CloudApiFetchErrorReason;
    };

export const CloudApiFetchErrorReason = {
  Timeout: "timeout",
} as const;

export type CloudApiFetchErrorReason =
  (typeof CloudApiFetchErrorReason)[keyof typeof CloudApiFetchErrorReason];

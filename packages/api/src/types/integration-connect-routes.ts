export const GOOGLE_OAUTH_CONNECT_PATH = "/api/integrations/google" as const;

export const GOOGLE_OAUTH_CALLBACK_PARAM = "google" as const;
export const GOOGLE_OAUTH_CALLBACK_MESSAGE_PARAM = "message" as const;

export const GoogleOAuthCallbackOutcome = {
  Success: "success",
  Error: "error",
} as const;

export type GoogleOAuthCallbackOutcome =
  (typeof GoogleOAuthCallbackOutcome)[keyof typeof GoogleOAuthCallbackOutcome];

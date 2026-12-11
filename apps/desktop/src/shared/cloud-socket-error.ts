export const CloudSocketState = {
  Degraded: "degraded",
  Disabled: "disabled",
  Idle: "idle",
  Online: "online",
} as const;

export type CloudSocketState =
  (typeof CloudSocketState)[keyof typeof CloudSocketState];

export const CloudSocketError = {
  HandshakeRefused: "unable to connect to server",
  DecryptionFailed:
    "Stored API key could not be decrypted — re-enter the key in Settings",
  MissingApiKey: "Missing API key for cloud socket connection",
} as const;

export const CloudSocketDegradedReason = {
  HandshakeRefused: "handshake_refused",
} as const;

export type CloudSocketDegradedReason =
  (typeof CloudSocketDegradedReason)[keyof typeof CloudSocketDegradedReason];

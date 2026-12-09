export const KeychainUnavailableReason = {
  UnsupportedPlatform: "unsupported_platform",
  ToolMissing: "tool_missing",
  ServiceUnavailable: "service_unavailable",
  WriteNotPersisted: "write_not_persisted",
  MalformedKey: "malformed_key",
} as const;
export type KeychainUnavailableReason =
  (typeof KeychainUnavailableReason)[keyof typeof KeychainUnavailableReason];

export class KeychainUnavailableError extends Error {
  readonly reason: KeychainUnavailableReason;
  readonly detail: string | undefined;

  constructor(reason: KeychainUnavailableReason, detail?: string) {
    super(
      detail
        ? `OS keychain unavailable (${reason}): ${detail}`
        : `OS keychain unavailable (${reason})`
    );
    this.name = "KeychainUnavailableError";
    this.reason = reason;
    this.detail = detail;
  }
}

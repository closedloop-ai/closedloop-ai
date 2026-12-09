import type { KeychainBackend } from "./keychain-backend.js";
import { runKeychainCommand } from "./keychain-command.js";
import {
  KeychainUnavailableError,
  KeychainUnavailableReason,
} from "./keychain-errors.js";

const SECRET_TOOL_BINARY = "secret-tool";

const TRAILING_NEWLINE = /\r?\n$/;

export const linuxSecretToolBackend: KeychainBackend = {
  read(item) {
    const result = runKeychainCommand(SECRET_TOOL_BINARY, [
      "lookup",
      "service",
      item.service,
      "account",
      item.account,
    ]);
    if (result.status === 0) {
      return result.stdout.replace(TRAILING_NEWLINE, "");
    }
    const stderr = result.stderr.trim();
    if (stderr.length === 0) {
      return null;
    }
    throw new KeychainUnavailableError(
      KeychainUnavailableReason.ServiceUnavailable,
      `secret-tool lookup exited ${result.status}: ${stderr}`
    );
  },

  write(item, secret) {
    if (linuxSecretToolBackend.read(item) !== null) {
      return;
    }
    const result = runKeychainCommand(
      SECRET_TOOL_BINARY,
      [
        "store",
        `--label=${item.label}`,
        "service",
        item.service,
        "account",
        item.account,
      ],
      secret
    );
    if (result.status !== 0) {
      throw new KeychainUnavailableError(
        KeychainUnavailableReason.ServiceUnavailable,
        `secret-tool store exited ${result.status}`
      );
    }
  },

  delete(item) {
    const result = runKeychainCommand(SECRET_TOOL_BINARY, [
      "clear",
      "service",
      item.service,
      "account",
      item.account,
    ]);
    const stderr = result.stderr.trim();
    if (result.status !== 0 && stderr.length > 0) {
      throw new KeychainUnavailableError(
        KeychainUnavailableReason.ServiceUnavailable,
        `secret-tool clear exited ${result.status}: ${stderr}`
      );
    }
  },
};

import type { KeychainBackend, KeychainItem } from "./keychain-backend.js";
import { runKeychainCommand } from "./keychain-command.js";
import {
  KeychainUnavailableError,
  KeychainUnavailableReason,
} from "./keychain-errors.js";

const SECURITY_BINARY = "/usr/bin/security";

const SECURITY_ITEM_NOT_FOUND_STATUS = 44;

const SECURITY_DUPLICATE_ITEM_STATUS = 45;

const TRAILING_NEWLINE = /\r?\n$/;

const INTERACTIVE_UNSAFE = /[\s"'\\]/;

export const macosKeychainBackend: KeychainBackend = {
  read(item) {
    const result = runKeychainCommand(SECURITY_BINARY, [
      "find-generic-password",
      "-s",
      item.service,
      "-a",
      item.account,
      "-w",
    ]);
    if (result.status === 0) {
      return result.stdout.replace(TRAILING_NEWLINE, "");
    }
    if (result.status === SECURITY_ITEM_NOT_FOUND_STATUS) {
      return null;
    }
    throw new KeychainUnavailableError(
      KeychainUnavailableReason.ServiceUnavailable,
      `security find-generic-password exited ${result.status}: ${result.stderr.trim()}`
    );
  },

  write(item, secret) {
    const command = addGenericPasswordCommand(item, secret);
    const result = runKeychainCommand(SECURITY_BINARY, ["-i"], command);
    if (
      result.status !== 0 &&
      result.status !== SECURITY_DUPLICATE_ITEM_STATUS
    ) {
      throw new KeychainUnavailableError(
        KeychainUnavailableReason.ServiceUnavailable,
        `security -i exited ${result.status}`
      );
    }
  },

  delete(item) {
    const result = runKeychainCommand(SECURITY_BINARY, [
      "delete-generic-password",
      "-s",
      item.service,
      "-a",
      item.account,
    ]);
    if (
      result.status !== 0 &&
      result.status !== SECURITY_ITEM_NOT_FOUND_STATUS
    ) {
      throw new KeychainUnavailableError(
        KeychainUnavailableReason.ServiceUnavailable,
        `security delete-generic-password exited ${result.status}: ${result.stderr.trim()}`
      );
    }
  },
};

function addGenericPasswordCommand(item: KeychainItem, secret: string): string {
  for (const value of [item.service, item.account, secret]) {
    if (value.length === 0 || INTERACTIVE_UNSAFE.test(value)) {
      throw new Error(
        "macOS keychain values must be non-empty and free of whitespace, quotes and backslashes"
      );
    }
  }
  return `add-generic-password -s ${item.service} -a ${item.account} -l "${item.label}" -w ${secret}\n`;
}

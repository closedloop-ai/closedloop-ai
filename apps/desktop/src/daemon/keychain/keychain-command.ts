import { spawnSync } from "node:child_process";
import {
  KeychainUnavailableError,
  KeychainUnavailableReason,
} from "./keychain-errors.js";

const KEYCHAIN_COMMAND_TIMEOUT_MS = 15_000;

export type KeychainCommandResult = {
  status: number;
  stdout: string;
  stderr: string;
};

export function runKeychainCommand(
  file: string,
  args: readonly string[],
  input?: string
): KeychainCommandResult {
  const result = spawnSync(file, args, {
    input,
    encoding: "utf8",
    timeout: KEYCHAIN_COMMAND_TIMEOUT_MS,
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (result.error !== undefined) {
    throw new KeychainUnavailableError(
      isMissingBinary(result.error)
        ? KeychainUnavailableReason.ToolMissing
        : KeychainUnavailableReason.ServiceUnavailable,
      `${file}: ${result.error.message}`
    );
  }
  if (result.status === null) {
    throw new KeychainUnavailableError(
      KeychainUnavailableReason.ServiceUnavailable,
      `${file} terminated by ${result.signal ?? "signal"}`
    );
  }
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

function isMissingBinary(error: Error): boolean {
  return Reflect.get(error, "code") === "ENOENT";
}

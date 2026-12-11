import fs from "node:fs";
import type { KeychainBackend } from "../../../src/daemon/keychain/keychain-backend.js";

/** Wide enough that two creators started together both look before either stores. */
export const FILE_KEYCHAIN_STORE_DELAY_MS = 400;

/**
 * A keychain in one file, shared by processes, with the Linux backend's
 * semantics: a write looks the item up and keeps one it finds, and otherwise
 * stores, replacing whatever landed in between. `storeDelayMs` widens the
 * window between that lookup and the store.
 */
export function fileKeychain(
  filePath: string,
  storeDelayMs = 0
): KeychainBackend {
  const read = (): string | null => {
    try {
      return fs.readFileSync(filePath, "utf8");
    } catch {
      return null;
    }
  };
  return {
    read,
    write(_item, secret) {
      if (read() !== null) {
        return;
      }
      Atomics.wait(
        new Int32Array(new SharedArrayBuffer(4)),
        0,
        0,
        storeDelayMs
      );
      fs.writeFileSync(filePath, secret);
    },
    delete() {
      fs.rmSync(filePath, { force: true });
    },
  };
}

import {
  DAEMON_STORE_KEY_ITEM,
  type KeychainBackend,
} from "../../../src/daemon/keychain/keychain-backend.js";
import { KeychainSafeStorage } from "../../../src/daemon/keychain/keychain-safe-storage.js";
import { FILE_KEYCHAIN_STORE_DELAY_MS, fileKeychain } from "./file-keychain.js";

// ISS-13458 test child: reports "ready", and on the parent's "go" seals a value
// with its first-use key, then reports the ciphertext. argv[2] is the shared
// keychain file; argv[3] the key-creation lock path, or "" for none.
const keychainPath = process.argv[2];
const lockPath = process.argv[3];

if (!(keychainPath && process.send)) {
  throw new Error("key-creator-child needs a keychain path and an IPC channel");
}
const send = process.send.bind(process);
const backend: KeychainBackend = fileKeychain(
  keychainPath,
  FILE_KEYCHAIN_STORE_DELAY_MS
);
const safeStorage = new KeychainSafeStorage(
  backend,
  DAEMON_STORE_KEY_ITEM,
  lockPath ? { path: lockPath } : undefined
);

process.on("message", (message) => {
  if (message !== "go") {
    return;
  }
  const sealed = safeStorage.encryptString("first-use");
  send({ sealed: sealed.toString("base64") });
});
process.on("disconnect", () => process.exit(0));
send("ready");

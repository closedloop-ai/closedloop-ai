import assert from "node:assert/strict";
import { afterEach, describe, test } from "vitest";
import {
  getElectronSafeStorage,
  type SafeStorageLike,
} from "../src/main/util/electron-safe-storage.js";

const SESSION_STORE_REQUIRES_ELECTRON =
  /DesktopSessionStore requires Electron main process or options\.safeStorage/;
const API_KEY_STORE_REQUIRES_ELECTRON =
  /ApiKeyStore requires Electron main process/;

const injected: SafeStorageLike = {
  isEncryptionAvailable: () => true,
  encryptString: (plainText) => Buffer.from(plainText),
  decryptString: (encrypted) => encrypted.toString(),
};

afterEach(() => {
  Reflect.deleteProperty(process.versions, "electron");
});

describe("getElectronSafeStorage (ISS-13454)", () => {
  test("an injected safe storage wins without reaching Electron", () => {
    assert.equal(getElectronSafeStorage(injected, "Owner"), injected);
  });

  test("under plain Node with nothing injected it throws, naming the owner", () => {
    assert.throws(
      () => getElectronSafeStorage(undefined, "DesktopSessionStore"),
      SESSION_STORE_REQUIRES_ELECTRON
    );
  });

  test("a module without safeStorage is refused even when Electron's version marker is set", () => {
    Object.defineProperty(process.versions, "electron", {
      value: "0.0.0-test",
      configurable: true,
    });
    assert.throws(
      () => getElectronSafeStorage(undefined, "ApiKeyStore"),
      API_KEY_STORE_REQUIRES_ELECTRON
    );
  });
});

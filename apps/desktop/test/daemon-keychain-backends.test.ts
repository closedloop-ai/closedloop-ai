import assert from "node:assert/strict";
import type { SpawnSyncReturns } from "node:child_process";
import { afterEach, describe, test, vi } from "vitest";

const spawnSyncMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", () => ({ spawnSync: spawnSyncMock }));

import {
  DAEMON_KEYCHAIN_SERVICE,
  DAEMON_STORE_KEY_ITEM,
} from "../src/daemon/keychain/keychain-backend.js";
import {
  KeychainUnavailableError,
  KeychainUnavailableReason,
} from "../src/daemon/keychain/keychain-errors.js";
import { createDaemonKeychainSafeStorage } from "../src/daemon/keychain/keychain-safe-storage.js";
import { linuxSecretToolBackend } from "../src/daemon/keychain/linux-secret-tool-backend.js";
import { macosKeychainBackend } from "../src/daemon/keychain/macos-keychain-backend.js";

const PASSWORD_ARGUMENT = /-w (\S+)\n$/;
const SECRET = "c2VjcmV0K3ZhbHVlLz0xMjM0NTY3ODkwYWJjZGVmZ2g=";

type SpawnCall = {
  file: string;
  args: readonly string[];
  input: string | undefined;
};

function spawnResult(
  status: number | null,
  stdout = "",
  stderr = "",
  error?: Error
): SpawnSyncReturns<string> {
  return {
    pid: 1,
    output: [null, stdout, stderr],
    stdout,
    stderr,
    status,
    signal: null,
    error,
  };
}

function calls(): SpawnCall[] {
  return spawnSyncMock.mock.calls.map(([file, args, options]) => ({
    file,
    args,
    input: options?.input,
  }));
}

function enoent(): Error {
  return Object.assign(new Error("spawnSync secret-tool ENOENT"), {
    code: "ENOENT",
  });
}

function reasonOf(fn: () => unknown): KeychainUnavailableReason {
  try {
    fn();
  } catch (error) {
    if (error instanceof KeychainUnavailableError) {
      return error.reason;
    }
    throw error;
  }
  throw new Error("expected a KeychainUnavailableError");
}

afterEach(() => {
  spawnSyncMock.mockReset();
});

describe("macOS keychain backend (ISS-13454)", () => {
  test("reads the daemon-owned generic password and strips the trailing newline", () => {
    spawnSyncMock.mockReturnValueOnce(spawnResult(0, `${SECRET}\n`));

    assert.equal(macosKeychainBackend.read(DAEMON_STORE_KEY_ITEM), SECRET);
    assert.deepEqual(calls(), [
      {
        file: "/usr/bin/security",
        args: [
          "find-generic-password",
          "-s",
          DAEMON_KEYCHAIN_SERVICE,
          "-a",
          DAEMON_STORE_KEY_ITEM.account,
          "-w",
        ],
        input: undefined,
      },
    ]);
  });

  test("errSecItemNotFound (44) is an absent item, any other failure is unavailable", () => {
    spawnSyncMock.mockReturnValueOnce(spawnResult(44, "", "not found"));
    assert.equal(macosKeychainBackend.read(DAEMON_STORE_KEY_ITEM), null);

    spawnSyncMock.mockReturnValueOnce(
      spawnResult(36, "", "User interaction is not allowed.")
    );
    assert.equal(
      reasonOf(() => macosKeychainBackend.read(DAEMON_STORE_KEY_ITEM)),
      KeychainUnavailableReason.ServiceUnavailable
    );
  });

  test("writes through `security -i` on stdin, never with the secret in argv", () => {
    spawnSyncMock.mockReturnValueOnce(spawnResult(0));

    macosKeychainBackend.write(DAEMON_STORE_KEY_ITEM, SECRET);

    const [call] = calls();
    assert.equal(call.file, "/usr/bin/security");
    assert.deepEqual(call.args, ["-i"]);
    assert.ok(!call.args.some((arg) => arg.includes(SECRET)));
    assert.equal(
      call.input,
      `add-generic-password -s ${DAEMON_KEYCHAIN_SERVICE} -a ${DAEMON_STORE_KEY_ITEM.account} -l "${DAEMON_STORE_KEY_ITEM.label}" -w ${SECRET}\n`
    );
  });

  test("a failed write is unavailable and does not echo stderr", () => {
    spawnSyncMock.mockReturnValueOnce(spawnResult(1, "", `echo ${SECRET}`));

    try {
      macosKeychainBackend.write(DAEMON_STORE_KEY_ITEM, SECRET);
      assert.fail("expected the write to throw");
    } catch (error) {
      assert.ok(error instanceof KeychainUnavailableError);
      assert.ok(!error.message.includes(SECRET));
    }
  });

  test("refuses a value `security -i` would split", () => {
    assert.throws(() =>
      macosKeychainBackend.write(DAEMON_STORE_KEY_ITEM, "two words")
    );
    assert.equal(spawnSyncMock.mock.calls.length, 0);
  });
});

describe("Linux secret-tool backend (ISS-13454)", () => {
  test("looks the item up by service and account", () => {
    spawnSyncMock.mockReturnValueOnce(spawnResult(0, SECRET));

    assert.equal(linuxSecretToolBackend.read(DAEMON_STORE_KEY_ITEM), SECRET);
    assert.deepEqual(calls(), [
      {
        file: "secret-tool",
        args: [
          "lookup",
          "service",
          DAEMON_KEYCHAIN_SERVICE,
          "account",
          DAEMON_STORE_KEY_ITEM.account,
        ],
        input: undefined,
      },
    ]);
  });

  test("a silent non-zero lookup is absent; one with stderr is unavailable", () => {
    spawnSyncMock.mockReturnValueOnce(spawnResult(1));
    assert.equal(linuxSecretToolBackend.read(DAEMON_STORE_KEY_ITEM), null);

    spawnSyncMock.mockReturnValueOnce(
      spawnResult(
        1,
        "",
        "secret-tool: Cannot autolaunch D-Bus without X11 $DISPLAY\n"
      )
    );
    assert.equal(
      reasonOf(() => linuxSecretToolBackend.read(DAEMON_STORE_KEY_ITEM)),
      KeychainUnavailableReason.ServiceUnavailable
    );
  });

  test("deletes the item by service and account; an absent item is not an error", () => {
    spawnSyncMock.mockReturnValueOnce(spawnResult(0));
    spawnSyncMock.mockReturnValueOnce(spawnResult(1));

    linuxSecretToolBackend.delete(DAEMON_STORE_KEY_ITEM);
    linuxSecretToolBackend.delete(DAEMON_STORE_KEY_ITEM);

    assert.deepEqual(calls()[0], {
      file: "secret-tool",
      args: [
        "clear",
        "service",
        DAEMON_KEYCHAIN_SERVICE,
        "account",
        DAEMON_STORE_KEY_ITEM.account,
      ],
      input: undefined,
    });
  });

  test("a delete the Secret Service refuses is unavailable", () => {
    spawnSyncMock.mockReturnValueOnce(
      spawnResult(1, "", "secret-tool: Cannot autolaunch D-Bus\n")
    );
    assert.equal(
      reasonOf(() => linuxSecretToolBackend.delete(DAEMON_STORE_KEY_ITEM)),
      KeychainUnavailableReason.ServiceUnavailable
    );
  });

  test("a missing secret-tool binary is ToolMissing", () => {
    spawnSyncMock.mockReturnValueOnce(spawnResult(null, "", "", enoent()));
    assert.equal(
      reasonOf(() => linuxSecretToolBackend.read(DAEMON_STORE_KEY_ITEM)),
      KeychainUnavailableReason.ToolMissing
    );
  });

  test("stores the secret from stdin, never in argv", () => {
    spawnSyncMock.mockReturnValueOnce(spawnResult(1));
    spawnSyncMock.mockReturnValueOnce(spawnResult(0));

    linuxSecretToolBackend.write(DAEMON_STORE_KEY_ITEM, SECRET);

    const [lookup, call] = calls();
    assert.equal(lookup.args[0], "lookup");
    assert.equal(call.file, "secret-tool");
    assert.deepEqual(call.args, [
      "store",
      `--label=${DAEMON_STORE_KEY_ITEM.label}`,
      "service",
      DAEMON_KEYCHAIN_SERVICE,
      "account",
      DAEMON_STORE_KEY_ITEM.account,
    ]);
    assert.equal(call.input, SECRET);
  });
});

describe("createDaemonKeychainSafeStorage over the real backends (ISS-13454)", () => {
  test("headless Linux with no Secret Service fails closed: unavailable, nothing written", () => {
    spawnSyncMock.mockReturnValue(
      spawnResult(
        1,
        "",
        "secret-tool: The name org.freedesktop.secrets was not provided by any .service files\n"
      )
    );
    const safeStorage = createDaemonKeychainSafeStorage("linux");

    assert.equal(safeStorage.isEncryptionAvailable(), false);
    assert.equal(
      reasonOf(() => safeStorage.assertAvailable()),
      KeychainUnavailableReason.ServiceUnavailable
    );
    assert.equal(
      reasonOf(() => safeStorage.encryptString("refresh-token")),
      KeychainUnavailableReason.ServiceUnavailable
    );
    assert.ok(calls().every((call) => call.args[0] === "lookup"));
  });

  test("first encrypt on macOS mints a key, stores it, and reads it back", () => {
    let stored: string | null = null;
    spawnSyncMock.mockImplementation((_file, args, options) => {
      if (args[0] === "-i") {
        stored = PASSWORD_ARGUMENT.exec(options.input)?.[1] ?? null;
        return spawnResult(0);
      }
      return stored === null ? spawnResult(44) : spawnResult(0, `${stored}\n`);
    });
    const safeStorage = createDaemonKeychainSafeStorage("darwin");

    const sealed = safeStorage.encryptString("refresh-token");

    assert.equal(safeStorage.decryptString(sealed), "refresh-token");
    assert.ok(stored !== null);
    assert.ok(!sealed.toString("latin1").includes("refresh-token"));
    assert.deepEqual(
      calls().map((call) => call.args[0]),
      ["find-generic-password", "-i", "find-generic-password"]
    );
  });

  test("losing the first-run key race on macOS uses the winner's key, not a throw", () => {
    const winnerKey = Buffer.alloc(32, 7).toString("base64");
    let lookups = 0;
    spawnSyncMock.mockImplementation((_file, args) => {
      if (args[0] === "-i") {
        return spawnResult(45);
      }
      lookups += 1;
      return lookups === 1 ? spawnResult(44) : spawnResult(0, `${winnerKey}\n`);
    });
    const loser = createDaemonKeychainSafeStorage("darwin");

    const sealed = loser.encryptString("refresh-token");

    spawnSyncMock.mockReset();
    spawnSyncMock.mockReturnValue(spawnResult(0, `${winnerKey}\n`));
    const winner = createDaemonKeychainSafeStorage("darwin");
    assert.equal(winner.decryptString(sealed), "refresh-token");
  });

  test("losing the first-run key race on Linux keeps the winner's key, not an overwrite", () => {
    const winnerKey = Buffer.alloc(32, 7).toString("base64");
    let stored: string | null = null;
    let lookups = 0;
    spawnSyncMock.mockImplementation((_file, args, options) => {
      if (args[0] === "store") {
        stored = options.input;
        return spawnResult(0);
      }
      lookups += 1;
      if (lookups === 2) {
        stored ??= winnerKey;
      }
      return stored === null ? spawnResult(1) : spawnResult(0, stored);
    });
    const loser = createDaemonKeychainSafeStorage("linux");

    const sealed = loser.encryptString("refresh-token");

    assert.equal(stored, winnerKey);
    spawnSyncMock.mockReset();
    spawnSyncMock.mockReturnValue(spawnResult(0, winnerKey));
    const winner = createDaemonKeychainSafeStorage("linux");
    assert.equal(winner.decryptString(sealed), "refresh-token");
  });

  test("a platform with no keychain backend is UnsupportedPlatform", () => {
    assert.equal(
      reasonOf(() => createDaemonKeychainSafeStorage("win32")),
      KeychainUnavailableReason.UnsupportedPlatform
    );
  });
});

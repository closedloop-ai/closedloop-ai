import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { DAEMON_STORE_KEY_ITEM } from "../src/daemon/keychain/keychain-backend.js";
import { KeychainUnavailableError } from "../src/daemon/keychain/keychain-errors.js";
import {
  KEYCHAIN_KEY_LOCK_FILE_NAME,
  withKeychainKeyLock,
} from "../src/daemon/keychain/keychain-key-lock.js";
import { KeychainSafeStorage } from "../src/daemon/keychain/keychain-safe-storage.js";
import { fileKeychain } from "./fixtures/keychain-key-lock/file-keychain.js";

const DESKTOP_DIR = fileURLToPath(new URL("..", import.meta.url));
const CHILD_FIXTURE = fileURLToPath(
  new URL("./fixtures/keychain-key-lock/key-creator-child.ts", import.meta.url)
);
const CHILD_TIMEOUT_MS = 60_000;
const STALE_AGE_S = 3600;

const reportSchema = z.object({ sealed: z.string() });

let dir: string;
let children: ChildProcess[] = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "keychain-key-lock-"));
});

afterEach(() => {
  for (const child of children) {
    child.kill();
  }
  children = [];
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("first-use key creation across processes (ISS-13458)", () => {
  it(
    "two concurrent creators both end up sealing under the one stored key",
    async () => {
      const keychainPath = path.join(dir, "keychain");
      const lockPath = path.join(dir, KEYCHAIN_KEY_LOCK_FILE_NAME);

      const sealed = await raceCreators(keychainPath, lockPath);

      const reader = new KeychainSafeStorage(
        fileKeychain(keychainPath),
        DAEMON_STORE_KEY_ITEM
      );
      for (const ciphertext of sealed) {
        expect(reader.decryptString(Buffer.from(ciphertext, "base64"))).toBe(
          "first-use"
        );
      }
      expect(fs.existsSync(lockPath)).toBe(false);
    },
    CHILD_TIMEOUT_MS
  );

  it("removes a lock its dead holder left and creates the key", async () => {
    const lockPath = path.join(dir, KEYCHAIN_KEY_LOCK_FILE_NAME);
    fs.writeFileSync(lockPath, String(await deadPid()));

    expect(withKeychainKeyLock(lockPath, () => "created")).toBe("created");
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it("removes a lock older than the stale age, even from a live pid", () => {
    const lockPath = path.join(dir, KEYCHAIN_KEY_LOCK_FILE_NAME);
    fs.writeFileSync(lockPath, String(process.pid));
    const old = Date.now() / 1000 - STALE_AGE_S;
    fs.utimesSync(lockPath, old, old);

    expect(withKeychainKeyLock(lockPath, () => "created")).toBe("created");
  });

  it("gives up on a live holder after the wait, without running the creator", () => {
    const lockPath = path.join(dir, KEYCHAIN_KEY_LOCK_FILE_NAME);
    fs.writeFileSync(lockPath, String(process.pid));
    let ran = false;

    expect(() =>
      withKeychainKeyLock(
        lockPath,
        () => {
          ran = true;
        },
        { waitMs: 50 }
      )
    ).toThrow(KeychainUnavailableError);
    expect(ran).toBe(false);
    expect(fs.existsSync(lockPath)).toBe(true);
  });
});

async function raceCreators(
  keychainPath: string,
  lockPath: string
): Promise<string[]> {
  const racers = await Promise.all(
    [0, 1].map(() => startCreator(keychainPath, lockPath))
  );
  const reports = racers.map(async (child) => {
    const [message] = await once(child, "message");
    return reportSchema.parse(message).sealed;
  });
  for (const child of racers) {
    child.send("go");
  }
  return Promise.all(reports);
}

async function startCreator(
  keychainPath: string,
  lockPath: string
): Promise<ChildProcess> {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", CHILD_FIXTURE, keychainPath, lockPath],
    { cwd: DESKTOP_DIR, stdio: ["ignore", "ignore", "pipe", "ipc"] }
  );
  children.push(child);
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) =>
      reject(new Error(`creator exited early (${code}): ${stderr}`))
    );
    child.once("message", (message) => {
      if (message === "ready") {
        resolve();
      } else {
        reject(new Error(`unexpected first message ${String(message)}`));
      }
    });
  });
  child.removeAllListeners("exit");
  return child;
}

async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  const exited = once(child, "exit");
  child.on("error", () => undefined);
  await exited;
  if (child.pid === undefined) {
    throw new Error("the short-lived child never got a pid");
  }
  return child.pid;
}

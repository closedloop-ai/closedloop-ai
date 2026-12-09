import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, test, vi } from "vitest";
import { registerDirectoryScopeIpcHandlers } from "../src/main/ipc/directory-scope-ipc.js";
import { createDesktopApi } from "../src/main/preload-common.js";
import {
  DirectoryScopeIpcChannel,
  type DirectoryScopePickPayload,
} from "../src/shared/directory-scope-ipc-channel.js";

const showOpenDialog = vi.fn();

vi.mock("electron", () => ({
  dialog: { showOpenDialog: (...args: unknown[]) => showOpenDialog(...args) },
}));

const checkPathReadableAsync = vi.fn();

vi.mock(
  "../src/main/collectors/engine/file-access-probe.js",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../src/main/collectors/engine/file-access-probe.js")
      >();
    return {
      ...actual,
      checkPathReadableAsync: (
        ...args: Parameters<typeof actual.checkPathReadableAsync>
      ) => checkPathReadableAsync(...args),
    };
  }
);

const HOME = os.homedir();
const PLAIN_DIR = path.join(HOME, "code", "orbit-api");
const PLAIN_DIR_LABEL = path.join("~", "code", "orbit-api");
const UNREADABLE_DIR = path.join("/opt", "orbit", "ledger");
const PROTECTED_ROOT = path.join(HOME, "Documents");
const PROTECTED_DESCENDANT = path.join(HOME, "Documents", "acme");
const PROTECTED_CLOUD_STORAGE = path.join(
  HOME,
  "Library",
  "CloudStorage",
  "Dropbox",
  "work"
);
const PROTECTED_VOLUME = path.join("/Volumes", "vault", "ledger");

type IpcListener = (event: unknown) => unknown;
type PickHandler = (
  event: unknown
) => Promise<DirectoryScopePickPayload | null>;

const UNTRUSTED_SENDER_ERROR = /untrusted sender/;
const TRUSTED_SENDER = { id: "trusted-renderer" };

function captureHandler(
  isTrustedSender: (sender: unknown) => boolean
): IpcListener {
  let listener: IpcListener | undefined;
  registerDirectoryScopeIpcHandlers(
    {
      handle: (channel, l) => {
        if (channel === DirectoryScopeIpcChannel.PickDirectory) {
          listener = l;
        }
      },
    },
    { isTrustedSender }
  );
  if (listener === undefined) {
    throw new Error("PickDirectory handler was not registered");
  }
  return listener;
}

function registerWithFakeIpcMain(
  isTrustedSender: (sender: unknown) => boolean = () => true
): PickHandler {
  const registered = captureHandler(isTrustedSender);
  return (event) =>
    registered(event) as Promise<DirectoryScopePickPayload | null>;
}

describe("registerDirectoryScopeIpcHandlers", () => {
  beforeEach(() => {
    showOpenDialog.mockReset();
    checkPathReadableAsync.mockReset();
  });

  test("rejects an untrusted sender before opening the native dialog", async () => {
    const handler = registerWithFakeIpcMain(() => false);
    await assert.rejects(() => handler({ sender: {} }), UNTRUSTED_SENDER_ERROR);
    assert.equal(showOpenDialog.mock.calls.length, 0);
  });

  test("returns null when the picker is cancelled", async () => {
    showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    const handler = registerWithFakeIpcMain();
    const result = await handler({ sender: {} });
    assert.equal(result, null);
  });

  test("returns null when the picker resolves with no path", async () => {
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [] });
    const handler = registerWithFakeIpcMain();
    const result = await handler({ sender: {} });
    assert.equal(result, null);
  });

  test("maps a readable, unprotected pick to a fully-open scope entry", async () => {
    showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [PLAIN_DIR],
    });
    checkPathReadableAsync.mockResolvedValue("readable");
    const handler = registerWithFakeIpcMain();
    const result = await handler({ sender: {} });
    assert.deepEqual(result, {
      label: PLAIN_DIR_LABEL,
      path: PLAIN_DIR,
      tccProtected: false,
      unreadable: false,
    });
  });

  test("maps a blocked readability verdict to unreadable: true", async () => {
    showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [UNREADABLE_DIR],
    });
    checkPathReadableAsync.mockResolvedValue("blocked");
    const handler = registerWithFakeIpcMain();
    const result = await handler({ sender: {} });
    assert.deepEqual(result, {
      label: UNREADABLE_DIR,
      path: UNREADABLE_DIR,
      tccProtected: false,
      unreadable: true,
    });
  });

  test("maps an absent readability verdict to unreadable: false, not a false denial", async () => {
    showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [PLAIN_DIR],
    });
    checkPathReadableAsync.mockResolvedValue("absent");
    const handler = registerWithFakeIpcMain();
    const result = await handler({ sender: {} });
    assert.ok(result);
    assert.equal(result.unreadable, false);
  });

  test("maps an unknown readability verdict to unreadable: true, never a confident add", async () => {
    showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [UNREADABLE_DIR],
    });
    checkPathReadableAsync.mockResolvedValue("unknown");
    const handler = registerWithFakeIpcMain();
    const result = await handler({ sender: {} });
    assert.ok(result);
    assert.equal(result.unreadable, true);
  });

  test("never probes readability on a TCC-protected pick", async () => {
    showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [PROTECTED_ROOT],
    });
    const handler = registerWithFakeIpcMain();
    const result = await handler({ sender: {} });
    assert.equal(checkPathReadableAsync.mock.calls.length, 0);
    assert.deepEqual(result, {
      label: path.join("~", "Documents"),
      path: PROTECTED_ROOT,
      tccProtected: true,
      unreadable: false,
    });
  });

  const protectedBeyondTheRoot = [
    ["a descendant of a protected home folder", PROTECTED_DESCENDANT],
    ["a folder under ~/Library/CloudStorage", PROTECTED_CLOUD_STORAGE],
    ["a folder on a mounted volume", PROTECTED_VOLUME],
  ] as const;

  for (const [description, picked] of protectedBeyondTheRoot) {
    test(`reports ${description} as TCC-protected`, async () => {
      showOpenDialog.mockResolvedValue({
        canceled: false,
        filePaths: [picked],
      });
      const handler = registerWithFakeIpcMain();
      const result = await handler({ sender: {} });
      assert.ok(result);
      assert.equal(result.tccProtected, true);
      assert.equal(checkPathReadableAsync.mock.calls.length, 0);
    });
  }
});

function createPickDirectoryHop() {
  const handlers = new Map<string, IpcListener>();
  const invokedChannels: string[] = [];

  registerDirectoryScopeIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    { isTrustedSender: (sender) => sender === TRUSTED_SENDER }
  );

  const desktopApi = createDesktopApi({
    invoke: (channel: string) => {
      invokedChannels.push(channel);
      const handler = handlers.get(channel);
      if (!handler) {
        return Promise.reject(
          new Error(`no main handler registered for ${channel}`)
        );
      }
      return Promise.resolve(handler({ sender: TRUSTED_SENDER }));
    },
    on: () => undefined,
    removeListener: () => undefined,
    send: () => undefined,
  });

  return { invokedChannels, desktopApi };
}

describe("the pick-directory preload hop", () => {
  beforeEach(() => {
    showOpenDialog.mockReset();
    checkPathReadableAsync.mockReset();
  });

  test("the preload method reaches the real main handler on its own channel", async () => {
    showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [PLAIN_DIR],
    });
    checkPathReadableAsync.mockResolvedValue("readable");
    const { invokedChannels, desktopApi } = createPickDirectoryHop();

    const payload = await desktopApi.pickDirectoryScopeEntry();

    assert.deepEqual(invokedChannels, [DirectoryScopeIpcChannel.PickDirectory]);
    assert.deepEqual(payload, {
      label: PLAIN_DIR_LABEL,
      path: PLAIN_DIR,
      tccProtected: false,
      unreadable: false,
    });
  });

  test("a cancelled pick crosses the hop as null, not as a rejection", async () => {
    showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    const { invokedChannels, desktopApi } = createPickDirectoryHop();

    assert.equal(await desktopApi.pickDirectoryScopeEntry(), null);
    assert.deepEqual(invokedChannels, [DirectoryScopeIpcChannel.PickDirectory]);
  });

  test("a protected pick crosses the hop protected, through the real predicate", async () => {
    showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [PROTECTED_DESCENDANT],
    });
    const { desktopApi } = createPickDirectoryHop();

    const payload = await desktopApi.pickDirectoryScopeEntry();

    assert.equal(payload?.tccProtected, true);
    assert.equal(checkPathReadableAsync.mock.calls.length, 0);
  });
});

import assert from "node:assert/strict";
import type { BrowserWindow, WebContents } from "electron";
import { test } from "vitest";
import { assertTrustedIpcSender } from "../src/main/ipc/ipc-trusted-sender.js";
import {
  isRendererWindowGone,
  isTrustedRendererSender,
} from "../src/main/ipc/renderer-ipc.js";
import {
  type RuntimeInfoIpcDeps,
  registerRuntimeInfoIpcHandlers,
} from "../src/main/ipc/runtime-info-ipc.js";
import {
  RENDERER_WINDOW_GONE_MESSAGE,
  UNTRUSTED_IPC_SENDER_MESSAGE,
} from "../src/shared/ipc-refusal-messages.js";
import { RuntimeInfoIpcChannel } from "../src/shared/runtime-info-ipc-channel.js";

const RENDERER = { id: 1 } as unknown as WebContents;
const FOREIGN = { id: 2 } as unknown as WebContents;

function liveWindow(): BrowserWindow {
  return {
    isDestroyed: () => false,
    webContents: RENDERER,
  } as unknown as BrowserWindow;
}

function destroyedWindow(): BrowserWindow {
  return {
    isDestroyed: () => true,
    get webContents(): WebContents {
      throw new Error("Object has been destroyed");
    },
  } as unknown as BrowserWindow;
}

test("the trust decision is unchanged: only the app's own live renderer passes", () => {
  assert.equal(isTrustedRendererSender(liveWindow(), RENDERER), true);
  assert.equal(isTrustedRendererSender(liveWindow(), FOREIGN), false);
  assert.equal(isTrustedRendererSender(destroyedWindow(), RENDERER), false);
  assert.equal(isTrustedRendererSender(null, RENDERER), false);
});

test("a torn-down window is reported as gone; a live one is not", () => {
  assert.equal(isRendererWindowGone(liveWindow()), false);
  assert.equal(isRendererWindowGone(destroyedWindow()), true);
  assert.equal(isRendererWindowGone(null), true);
});

test("a teardown refusal names the teardown, not an untrusted sender", () => {
  const window = destroyedWindow();
  assert.throws(
    () =>
      assertTrustedIpcSender(
        (sender) => isTrustedRendererSender(window, sender as WebContents),
        { sender: RENDERER },
        () => isRendererWindowGone(window)
      ),
    new RegExp(RENDERER_WINDOW_GONE_MESSAGE)
  );
});

test("a genuinely foreign sender is still refused as untrusted, window alive", () => {
  const window = liveWindow();
  assert.throws(
    () =>
      assertTrustedIpcSender(
        (sender) => isTrustedRendererSender(window, sender as WebContents),
        { sender: FOREIGN },
        () => isRendererWindowGone(window)
      ),
    new RegExp(UNTRUSTED_IPC_SENDER_MESSAGE)
  );
});

test("the window-gone probe cannot GRANT access — only label a refusal", () => {
  const window = liveWindow();
  assert.throws(
    () =>
      assertTrustedIpcSender(
        (sender) => isTrustedRendererSender(window, sender as WebContents),
        { sender: FOREIGN },
        () => true
      ),
    new RegExp(RENDERER_WINDOW_GONE_MESSAGE),
    "a mislabelled refusal is still a refusal"
  );
  assert.doesNotThrow(() =>
    assertTrustedIpcSender(
      (sender) => isTrustedRendererSender(window, sender as WebContents),
      { sender: RENDERER },
      () => true
    )
  );
});

test("the runtime-status registrar actually wires the probe through", () => {
  const handlers = new Map<string, (event: unknown) => unknown>();
  registerRuntimeInfoIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener as (event: unknown) => unknown);
      },
    },
    {
      isTrustedSender: () => false,
      isRendererWindowGone: () => true,
    } as unknown as RuntimeInfoIpcDeps
  );

  const handler = handlers.get(RuntimeInfoIpcChannel.GetRuntimeStatus);
  assert.ok(handler, "the runtime-status channel was registered");
  assert.throws(
    () => handler({ sender: RENDERER }),
    new RegExp(RENDERER_WINDOW_GONE_MESSAGE)
  );
});

test("with no probe wired at all, the message is exactly what it always was", () => {
  const window = liveWindow();
  assert.throws(
    () =>
      assertTrustedIpcSender(
        (sender) => isTrustedRendererSender(window, sender as WebContents),
        { sender: FOREIGN }
      ),
    new RegExp(UNTRUSTED_IPC_SENDER_MESSAGE),
    "every unwired caller keeps today's behavior byte for byte"
  );
});

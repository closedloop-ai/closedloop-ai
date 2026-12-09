import assert from "node:assert/strict";
import {
  DesktopSignInFraming,
  DesktopSignInMethod,
  DesktopSignInProvider,
} from "@repo/api/src/types/desktop-authorize-url";
import { test } from "vitest";
import { createDesktopApi } from "../src/main/preload-common.js";

const BEGIN_SIGN_IN_CHANNEL = "desktop:begin-desktop-sign-in";

type Listener = (...args: never[]) => void;

function createIpcStub() {
  const calls: { channel: string; args: unknown[] }[] = [];
  return {
    calls,
    ipc: {
      invoke: (channel: string, ...args: unknown[]) => {
        calls.push({ channel, args });
        return Promise.resolve({ ok: true });
      },
      send: () => undefined,
      on: (_channel: string, _listener: Listener) => undefined,
      removeListener: (_channel: string, _listener: Listener) => undefined,
    },
  };
}

test("beginDesktopSignIn forwards the picked provider over IPC", async () => {
  const { ipc, calls } = createIpcStub();

  await createDesktopApi(ipc).beginDesktopSignIn(DesktopSignInProvider.Google);

  const call = calls.find((c) => c.channel === BEGIN_SIGN_IN_CHANNEL);
  assert.ok(call, "the begin-sign-in channel was invoked");
  assert.deepEqual(call.args, [
    DesktopSignInProvider.Google,
    undefined,
    undefined,
    undefined,
  ]);
});

test("beginDesktopSignIn forwards the email method and hint over IPC", async () => {
  const { ipc, calls } = createIpcStub();

  await createDesktopApi(ipc).beginDesktopSignIn(
    DesktopSignInMethod.Email,
    "kerensa+desktop@closedloop.ai",
    DesktopSignInFraming.SignIn
  );

  const call = calls.find((c) => c.channel === BEGIN_SIGN_IN_CHANNEL);
  assert.ok(call, "the begin-sign-in channel was invoked");
  assert.deepEqual(call.args, [
    DesktopSignInMethod.Email,
    "kerensa+desktop@closedloop.ai",
    DesktopSignInFraming.SignIn,
    undefined,
  ]);
});

test("beginDesktopSignIn sends no provider when the caller names none", async () => {
  const { ipc, calls } = createIpcStub();

  await createDesktopApi(ipc).beginDesktopSignIn();

  const call = calls.find((c) => c.channel === BEGIN_SIGN_IN_CHANNEL);
  assert.ok(call, "the begin-sign-in channel was invoked");
  assert.deepEqual(call.args, [undefined, undefined, undefined, undefined]);
});

test("beginDesktopSignIn forwards the sign-in options over IPC", async () => {
  const { ipc, calls } = createIpcStub();

  await createDesktopApi(ipc).beginDesktopSignIn(
    undefined,
    undefined,
    undefined,
    { confirmAccount: true }
  );

  const call = calls.find((c) => c.channel === BEGIN_SIGN_IN_CHANNEL);
  assert.ok(call, "the begin-sign-in channel was invoked");
  assert.deepEqual(call.args, [
    undefined,
    undefined,
    undefined,
    { confirmAccount: true },
  ]);
});

import assert from "node:assert/strict";
import { test } from "vitest";
import {
  DesktopIdentityIpcChannels,
  registerDesktopIdentityIpcHandlers,
} from "../src/main/ipc/desktop-identity-ipc.js";
import { DesktopFeatureFlagsIpcChannel } from "../src/shared/desktop-feature-flags-channel.js";

type IpcHandler = (event: unknown) => unknown;

const TRUSTED_EVENT = { sender: "trusted" };
const UNTRUSTED_EVENT = { sender: "evil" };

const IDENTITY_CHANNELS = Object.values(DesktopIdentityIpcChannels);

function register(
  isTrustedSender: (sender: unknown) => boolean,
  calls: { getAccessToken: number; getApiOrigin: number },
  getAccountAdmission?: () => {
    userId: string;
    organizationId: string;
    generation: number;
  } | null
): Map<string, IpcHandler> {
  const handlers = new Map<string, IpcHandler>();
  registerDesktopIdentityIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    {
      isTrustedSender,
      getAccessToken: () => {
        calls.getAccessToken += 1;
        return Promise.resolve(null);
      },
      getApiOrigin: () => {
        calls.getApiOrigin += 1;
        return "https://api.test";
      },
      getAccountAdmission,
    }
  );
  return handlers;
}

test("every identity handler returns null for an untrusted sender before resolving token/origin", async () => {
  const calls = { getAccessToken: 0, getApiOrigin: 0 };
  const handlers = register(() => false, calls);

  for (const channel of IDENTITY_CHANNELS) {
    const result = await handlers.get(channel)?.(UNTRUSTED_EVENT);
    assert.equal(
      result,
      null,
      `channel ${channel} must return null for an untrusted sender`
    );
  }
  assert.equal(calls.getAccessToken, 0);
  assert.equal(calls.getApiOrigin, 0);
});

test("an absent account admission refuses every identity read before token resolution", async () => {
  const calls = { getAccessToken: 0, getApiOrigin: 0 };
  const handlers = register(
    () => true,
    calls,
    () => null
  );

  for (const channel of IDENTITY_CHANNELS) {
    assert.equal(await handlers.get(channel)?.(TRUSTED_EVENT), null);
  }
  assert.equal(calls.getAccessToken, 0);
  assert.equal(calls.getApiOrigin, 0);
});

test("a trusted sender delegates to the identity fetch and resolves token + origin", async () => {
  const calls = { getAccessToken: 0, getApiOrigin: 0 };
  const handlers = register(() => true, calls);

  const result = await handlers.get(
    DesktopIdentityIpcChannels.GetDesktopIdentity
  )?.(TRUSTED_EVENT);

  assert.equal(result, null);
  assert.ok(
    calls.getAccessToken >= 1,
    "a trusted sender must resolve the access token"
  );
});

test("the feature-flag assignment handler is registered on the shared channel and delegates past the gate", async () => {
  const calls = { getAccessToken: 0, getApiOrigin: 0 };
  const handlers = register(() => true, calls);

  const result = await handlers.get(DesktopFeatureFlagsIpcChannel.Get)?.(
    TRUSTED_EVENT
  );

  assert.equal(result, null);
  assert.ok(
    calls.getAccessToken >= 1,
    "a trusted sender must resolve the access token"
  );
});

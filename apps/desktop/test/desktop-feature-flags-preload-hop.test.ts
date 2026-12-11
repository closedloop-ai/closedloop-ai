import assert from "node:assert/strict";
import { afterEach, test } from "vitest";
import { publishAnonymousDesktopFeatureFlagsSource } from "../src/main/auth/desktop-feature-flags-client.js";
import { registerDesktopIdentityIpcHandlers } from "../src/main/ipc/desktop-identity-ipc.js";
import { registerE2eFeatureFlagSeedIpcHandler } from "../src/main/ipc/e2e-feature-flag-seed-ipc.js";
import { createDesktopApi } from "../src/main/preload-common.js";
import { DesktopFeatureFlagsIpcChannel } from "../src/shared/desktop-feature-flags-channel.js";

const TRUSTED_SENDER = { id: "trusted-renderer" };
const API_ORIGIN = "https://api.closedloop.test";
const ACCESS_TOKEN = "access-token";
const ASSIGNMENT = {
  userId: "user_desktop_1",
  resolved: true,
  flags: { "agents-nav": true, "branches-cohort-transparency": false },
};

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  publishAnonymousDesktopFeatureFlagsSource(null);
});

function createHop({
  isTrustedSender = (sender: unknown) => sender === TRUSTED_SENDER,
  body = JSON.stringify({ success: true, data: ASSIGNMENT }),
  status = 200,
  getAccountAdmission = undefined as
    | (() => {
        userId: string;
        organizationId: string;
        generation: number;
      } | null)
    | undefined,
} = {}) {
  const handlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => unknown
  >();
  const invokedChannels: string[] = [];
  const requests: { url: string; init: RequestInit }[] = [];

  globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    return Promise.resolve(new Response(body, { status }));
  }) as typeof fetch;

  registerDesktopIdentityIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    {
      isTrustedSender,
      getAccessToken: () => Promise.resolve<string | null>(ACCESS_TOKEN),
      getApiOrigin: () => API_ORIGIN,
      getAccountAdmission,
    }
  );

  const desktopApi = createDesktopApi({
    invoke: (channel: string, ...args: unknown[]) => {
      invokedChannels.push(channel);
      const handler = handlers.get(channel);
      if (!handler) {
        return Promise.reject(
          new Error(`no main handler registered for ${channel}`)
        );
      }
      return Promise.resolve(handler({ sender: TRUSTED_SENDER }, ...args));
    },
    on: () => undefined,
    removeListener: () => undefined,
    send: () => undefined,
  });

  return { desktopApi, invokedChannels, requests };
}

test("the preload method reaches the API through the real channel and main handler", async () => {
  const { desktopApi, invokedChannels, requests } = createHop();

  const assignment = await desktopApi.getDesktopFeatureFlags();

  assert.deepEqual(invokedChannels, [DesktopFeatureFlagsIpcChannel.Get]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, `${API_ORIGIN}/desktop/feature-flags`);
  assert.equal(
    (requests[0].init.headers as Record<string, string>).Authorization,
    `Bearer ${ACCESS_TOKEN}`
  );
  assert.deepEqual(assignment, ASSIGNMENT);
});

test("a failed API read arrives at the preload boundary as null, never as a partial assignment", async () => {
  const { desktopApi, invokedChannels } = createHop({
    body: "nope",
    status: 500,
  });

  assert.equal(await desktopApi.getDesktopFeatureFlags(), null);
  assert.deepEqual(invokedChannels, [DesktopFeatureFlagsIpcChannel.Get]);
});

test("an untrusted sender is refused before the API is ever called", async () => {
  const { desktopApi, requests } = createHop({ isTrustedSender: () => false });

  assert.equal(await desktopApi.getDesktopFeatureFlags(), null);
  assert.deepEqual(requests, []);
});

const NODE_UUID = "44444444-4444-4444-8444-444444444444";
const ANONYMOUS_ASSIGNMENT = {
  userId: NODE_UUID,
  resolved: true,
  flags: {},
};

test("a signed-out install reads the anonymous mode by node_uuid, with no credential", async () => {
  publishAnonymousDesktopFeatureFlagsSource({
    getApiOrigin: () => API_ORIGIN,
    getNodeUuid: () => NODE_UUID,
  });
  const { desktopApi, invokedChannels, requests } = createHop({
    body: JSON.stringify({ success: true, data: ANONYMOUS_ASSIGNMENT }),
    getAccountAdmission: () => null,
  });

  const assignment = await desktopApi.getDesktopFeatureFlags();

  assert.deepEqual(invokedChannels, [DesktopFeatureFlagsIpcChannel.Get]);
  assert.equal(requests.length, 1);
  assert.equal(
    requests[0].url,
    `${API_ORIGIN}/desktop/feature-flags/anonymous`
  );
  const headers = requests[0].init.headers as Record<string, string>;
  assert.equal(headers["x-desktop-node-uuid"], NODE_UUID);
  assert.equal("Authorization" in headers, false);
  assert.deepEqual(assignment, ANONYMOUS_ASSIGNMENT);
});

test("a signed-out read on a launch with no anonymous source (unpackaged) is null and never reaches the network", async () => {
  const { desktopApi, requests } = createHop({
    getAccountAdmission: () => null,
  });

  assert.equal(await desktopApi.getDesktopFeatureFlags(), null);
  assert.deepEqual(requests, []);
});

test("the E2E seam's preload method reaches its own channel, and serves null with no seed", async () => {
  const invokedChannels: string[] = [];
  const handlers = new Map<string, (event: unknown) => unknown>();

  registerE2eFeatureFlagSeedIpcHandler(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener as (event: unknown) => unknown);
      },
    },
    {
      isTrustedSender: (sender) => sender === TRUSTED_SENDER,
      isPackaged: () => false,
      getArgv: () => ["electron", "."],
      getUserDataPath: () => "/nonexistent-profile",
    }
  );

  const desktopApi = createDesktopApi({
    invoke: (channel: string, ...args: unknown[]) => {
      invokedChannels.push(channel);
      const handler = handlers.get(channel);
      if (!handler) {
        return Promise.reject(
          new Error(`no main handler registered for ${channel}`)
        );
      }
      return Promise.resolve(handler({ sender: TRUSTED_SENDER, args }));
    },
    on: () => undefined,
    removeListener: () => undefined,
    send: () => undefined,
  });

  assert.equal(await desktopApi.getE2eSeededFeatureFlags(), null);
  assert.deepEqual(invokedChannels, [DesktopFeatureFlagsIpcChannel.GetE2eSeed]);
});

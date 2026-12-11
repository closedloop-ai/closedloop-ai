import assert from "node:assert/strict";
import { test } from "vitest";
import { fetchDesktopIdentity } from "../src/main/auth/desktop-identity-client.js";
import { sessionFetchStub } from "./session-fetch-test-utils.js";

const API_ORIGIN = "https://api.closedloop.test";
const IDENTITY = {
  userId: "user-1",
  organizationId: "org-1",
  email: "kerensa@closedloop.ai",
  firstName: "Kerensa",
  lastName: "Whitlock",
  organizationName: "Acme Inc",
};

const options = (overrides: {
  fetch: typeof fetch;
  token?: string | null;
  origin?: string;
}) => ({
  fetch: overrides.fetch,
  getAccessToken: () =>
    Promise.resolve<string | null>(
      "token" in overrides ? (overrides.token ?? null) : "access-token"
    ),
  getApiOrigin: () => overrides.origin ?? API_ORIGIN,
});

test("fetchDesktopIdentity unwraps the success envelope and Bearer-auths", async () => {
  const { fetchImpl, calls } = sessionFetchStub(
    new Response(JSON.stringify({ success: true, data: IDENTITY }), {
      status: 200,
    })
  );

  const result = await fetchDesktopIdentity(options({ fetch: fetchImpl }));

  assert.deepEqual(result, IDENTITY);
  assert.equal(calls[0].url, `${API_ORIGIN}/desktop/identity`);
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer access-token");
});

test("fetchDesktopIdentity returns null without an access token", async () => {
  const { fetchImpl, calls } = sessionFetchStub(
    new Response("{}", { status: 200 })
  );

  const result = await fetchDesktopIdentity(
    options({ fetch: fetchImpl, token: null })
  );

  assert.equal(result, null);
  assert.equal(calls.length, 0);
});

test("fetchDesktopIdentity returns null on a non-2xx response", async () => {
  const { fetchImpl } = sessionFetchStub(new Response("nope", { status: 401 }));

  const result = await fetchDesktopIdentity(options({ fetch: fetchImpl }));

  assert.equal(result, null);
});

test("fetchDesktopIdentity returns null on a schema-invalid body", async () => {
  const { fetchImpl } = sessionFetchStub(
    new Response(JSON.stringify({ success: true, data: { userId: 1 } }), {
      status: 200,
    })
  );

  const result = await fetchDesktopIdentity(options({ fetch: fetchImpl }));

  assert.equal(result, null);
});

test("fetchDesktopIdentity: a truncated body missing a REQUIRED field fails closed to null (not degrade)", async () => {
  const { organizationId: _dropped, ...truncated } = IDENTITY;
  const { fetchImpl } = sessionFetchStub(
    new Response(JSON.stringify({ success: true, data: truncated }), {
      status: 200,
    })
  );

  const result = await fetchDesktopIdentity(options({ fetch: fetchImpl }));

  assert.equal(result, null);
});

test("ISS-11449: a server still sending the retired policy fields parses, and they are ignored", async () => {
  const legacyServerIdentity = {
    ...IDENTITY,
    sessionSyncPolicyEnabled: false,
    sessionSyncPolicySupported: true,
  };
  const { fetchImpl } = sessionFetchStub(
    new Response(
      JSON.stringify({ success: true, data: legacyServerIdentity }),
      {
        status: 200,
      }
    )
  );

  const result = await fetchDesktopIdentity(options({ fetch: fetchImpl }));

  assert.ok(result);
  assert.equal(result.userId, IDENTITY.userId);
  assert.equal(result.organizationId, IDENTITY.organizationId);
  assert.equal(result.organizationName, IDENTITY.organizationName);
});

test("fetchDesktopIdentity refuses a non-string image field instead of passing it through", async () => {
  const { fetchImpl } = sessionFetchStub(
    new Response(
      JSON.stringify({
        success: true,
        data: { ...IDENTITY, organizationImageUrl: 42 },
      }),
      { status: 200 }
    )
  );

  const result = await fetchDesktopIdentity(options({ fetch: fetchImpl }));

  assert.equal(result, null);
});

test("fetchDesktopIdentity accepts the images present, null, and absent", async () => {
  const withImages = sessionFetchStub(
    new Response(
      JSON.stringify({
        success: true,
        data: {
          ...IDENTITY,
          organizationImageUrl: "https://img.clerk.com/org",
          userImageUrl: null,
        },
      }),
      { status: 200 }
    )
  );

  const result = await fetchDesktopIdentity(
    options({ fetch: withImages.fetchImpl })
  );

  assert.equal(result?.organizationImageUrl, "https://img.clerk.com/org");
  assert.equal(result?.userImageUrl, null);

  const withoutImages = sessionFetchStub(
    new Response(JSON.stringify({ success: true, data: IDENTITY }), {
      status: 200,
    })
  );

  const older = await fetchDesktopIdentity(
    options({ fetch: withoutImages.fetchImpl })
  );

  assert.equal(older?.organizationImageUrl, undefined);
  assert.equal(older?.userImageUrl, undefined);
});

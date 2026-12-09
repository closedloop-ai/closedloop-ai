import assert from "node:assert/strict";
import { test } from "vitest";
import { isHttpAgentSessionSyncReady } from "../src/main/agent-sync/agent-session-sync-transport.js";
import { DesktopAuthStatus } from "../src/shared/contracts.js";

test("HTTP readiness requires BOTH a live session and a nameable compute target", () => {
  assert.equal(
    isHttpAgentSessionSyncReady({
      authStatus: DesktopAuthStatus.Authenticated,
      hasComputeTargetIdentity: true,
    }),
    true
  );
  assert.equal(
    isHttpAgentSessionSyncReady({
      authStatus: DesktopAuthStatus.Authenticated,
      hasComputeTargetIdentity: false,
    }),
    false
  );
  for (const authStatus of [
    DesktopAuthStatus.SignedOut,
    DesktopAuthStatus.Loading,
    DesktopAuthStatus.RefreshFailed,
  ]) {
    assert.equal(
      isHttpAgentSessionSyncReady({
        authStatus,
        hasComputeTargetIdentity: true,
      }),
      false,
      `${authStatus} must not enable the HTTP transport`
    );
  }
});

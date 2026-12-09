import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";
import { makeController } from "./helpers/managed-onboarding-controller-harness.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ManagedOnboardingController.getOnboardingState", () => {
  test("reports not-complete with idle managed provisioning by default", () => {
    const h = makeController({ hasApiKey: false });
    const state = h.controller.getOnboardingState();
    assert.equal(state.completed, false);
    assert.equal(state.hasStoredApiKey, false);
    assert.deepEqual(state.managedProvisioning, { status: "idle" });
  });

  test("reflects a stored API key in hasStoredApiKey", () => {
    const h = makeController({ hasApiKey: true });
    const state = h.controller.getOnboardingState();
    assert.equal(state.hasStoredApiKey, true);
  });
});

describe("ManagedOnboardingController.cancelManagedOnboardingForUserChange", () => {
  test("cancels silently (no renderer notification) when state is idle", () => {
    const h = makeController();
    h.controller.cancelManagedOnboardingForUserChange("profile switched");
    assert.equal(h.desktopWindow.sendToRenderer.mock.calls.length, 0);
    assert.deepEqual(h.controller.getOnboardingState().managedProvisioning, {
      status: "idle",
    });
  });
});

describe("ManagedOnboardingController.maybeAutoProvisionManagedKey", () => {
  test("no-ops when already holding a DESKTOP_MANAGED key", async () => {
    const h = makeController({
      apiKeyProvenance: "DESKTOP_MANAGED",
    });
    await h.controller.maybeAutoProvisionManagedKey();
    assert.equal(h.desktopSessionManager.getAccessToken.mock.calls.length, 0);
  });

  test("no-ops while shutting down", async () => {
    const h = makeController({ shuttingDown: true });
    await h.controller.maybeAutoProvisionManagedKey();
    assert.equal(h.desktopSessionManager.getAccessToken.mock.calls.length, 0);
  });

  test("stops before key work when there is no access token", async () => {
    const h = makeController({
      apiKeyProvenance: "USER_CREATED",
      accessToken: null,
    });
    await h.controller.maybeAutoProvisionManagedKey();
    assert.equal(h.desktopSessionManager.getAccessToken.mock.calls.length, 1);
    assert.equal(h.gatewaySigningKeyStore.getOrCreate.mock.calls.length, 0);
    assert.equal(h.apiKeyStore.setApiKey.mock.calls.length, 0);
  });

  test("reports PoP-unavailable and stops when the signing key cannot be created", async () => {
    const h = makeController({
      apiKeyProvenance: "USER_CREATED",
      accessToken: "desktop-session-jwt",
      getOrCreateResult: { ok: false, reason: "keystore_locked" },
    });
    await h.controller.maybeAutoProvisionManagedKey();
    assert.deepEqual(h.reportDesktopPopUnavailable.mock.calls[0], [
      "managed_key_auto_provision",
      "keystore_locked",
    ]);
    assert.equal(h.apiKeyStore.setApiKey.mock.calls.length, 0);
  });
});

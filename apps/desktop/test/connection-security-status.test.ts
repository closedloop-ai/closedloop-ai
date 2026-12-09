import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { resolveConnectionSecurityStatus } from "../src/main/settings/connection-security-status.js";
import { ConnectionSecurityMode } from "../src/shared/connection-security.js";

const SIGNING_AVAILABLE = () => true;
const SIGNING_UNAVAILABLE = () => false;

describe("resolveConnectionSecurityStatus", () => {
  it("reports unconfigured before anything else, even with a managed provenance", () => {
    const status = resolveConnectionSecurityStatus(
      { hasApiKey: false, source: "none", provenance: "DESKTOP_MANAGED" },
      SIGNING_AVAILABLE
    );

    assert.equal(status.mode, ConnectionSecurityMode.Unconfigured);
  });

  it("reports standard for a user-created key, even with signing available", () => {
    const status = resolveConnectionSecurityStatus(
      { hasApiKey: true, source: "safeStorage", provenance: "USER_CREATED" },
      SIGNING_AVAILABLE
    );

    assert.equal(status.mode, ConnectionSecurityMode.Standard);
  });

  it("reports standard when the provenance is absent, not enhanced", () => {
    const status = resolveConnectionSecurityStatus(
      { hasApiKey: true, source: "safeStorage" },
      SIGNING_AVAILABLE
    );

    assert.equal(status.mode, ConnectionSecurityMode.Standard);
  });

  it("reports signing-unavailable for a managed key whose key pair will not load", () => {
    const status = resolveConnectionSecurityStatus(
      { hasApiKey: true, source: "safeStorage", provenance: "DESKTOP_MANAGED" },
      SIGNING_UNAVAILABLE
    );

    assert.equal(status.mode, ConnectionSecurityMode.SigningUnavailable);
  });

  it("reports enhanced only when the key is managed AND signing loads", () => {
    const status = resolveConnectionSecurityStatus(
      { hasApiKey: true, source: "safeStorage", provenance: "DESKTOP_MANAGED" },
      SIGNING_AVAILABLE
    );

    assert.equal(status.mode, ConnectionSecurityMode.Enhanced);
  });

  it("does not load the key pair for a verdict that cannot depend on it", () => {
    let loads = 0;
    resolveConnectionSecurityStatus(
      { hasApiKey: false, source: "none" },
      () => {
        loads++;
        return true;
      }
    );

    assert.equal(loads, 0);
  });
});

import {
  ConnectionSecurityMode,
  type ConnectionSecurityStatus,
} from "../../shared/connection-security.js";
import type { ApiKeyStatus } from "./api-key-store.js";

const DESKTOP_MANAGED_PROVENANCE = "DESKTOP_MANAGED";

export function resolveConnectionSecurityStatus(
  apiKeyStatus: ApiKeyStatus,
  isSigningAvailable: () => boolean
): ConnectionSecurityStatus {
  if (!apiKeyStatus.hasApiKey) {
    return {
      mode: ConnectionSecurityMode.Unconfigured,
      detail: "No cloud API key is configured.",
    };
  }
  if (apiKeyStatus.provenance !== DESKTOP_MANAGED_PROVENANCE) {
    return {
      mode: ConnectionSecurityMode.Standard,
      detail: "Using a manually configured bearer key.",
    };
  }
  if (!isSigningAvailable()) {
    return {
      mode: ConnectionSecurityMode.SigningUnavailable,
      detail: "Managed key is present but request signing is unavailable.",
    };
  }
  return {
    mode: ConnectionSecurityMode.Enhanced,
    detail: "Managed key with request signing is configured.",
  };
}

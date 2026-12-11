import { ApiKeyIpcChannel } from "../../shared/api-key-ipc-channel.js";
import type { AdminKeyVendor } from "../cost/admin-key-store.js";
import type { CostReconciliationService } from "../cost/cost-reconciliation-service.js";
import type { ApiKeyStore } from "../settings/api-key-store.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";
import { normalizeClosedloopApiKey } from "./profile-config-ipc.js";

type IpcMainLike = {
  handle: (
    channel: ApiKeyIpcChannel,
    listener: (event: unknown, payload?: unknown) => unknown
  ) => void;
};

type ApiKeyIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  apiKeyStore: ApiKeyStore;
  costReconciliation: CostReconciliationService;
  cancelManagedOnboardingForUserChange: (reason: string) => void;
  warmTelemetryOrgIdentity: () => void;
  restartCloudRegistration: () => void;
  onApiKeyChanged: () => void;
  isManualApiKeyEntryDisabled: () => boolean;
  isCredentialMutationAllowed?: () => boolean;
};

function parseAdminKeyVendor(value: unknown): AdminKeyVendor {
  if (value === "anthropic" || value === "openai") {
    return value;
  }
  throw new Error("Admin key vendor must be 'anthropic' or 'openai'");
}

function parseSetAdminKeyPayload(value: unknown): {
  vendor: AdminKeyVendor;
  key: string;
} {
  if (typeof value !== "object" || value === null) {
    throw new Error("set-admin-key payload must be an object");
  }
  const record = value as Record<string, unknown>;
  const vendor = parseAdminKeyVendor(record.vendor);
  if (typeof record.key !== "string") {
    throw new Error("Admin key must be a string");
  }
  return { vendor, key: record.key };
}

export function registerApiKeyIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: ApiKeyIpcDeps
): void {
  ipcMainLike.handle(ApiKeyIpcChannel.GetApiKeyStatus, () =>
    deps.apiKeyStore.getStatus()
  );

  ipcMainLike.handle(ApiKeyIpcChannel.SetApiKey, (event, apiKey) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    if (deps.isCredentialMutationAllowed?.() === false) {
      throw new Error(
        "API key changes are unavailable during sign-out cleanup"
      );
    }
    if (deps.isManualApiKeyEntryDisabled()) {
      throw new Error(
        "Manual API key entry is disabled; the desktop relay key is provisioned automatically."
      );
    }
    const trimmed = normalizeClosedloopApiKey(apiKey);
    deps.cancelManagedOnboardingForUserChange("a manual API key was set");
    deps.apiKeyStore.setApiKey(trimmed);
    deps.warmTelemetryOrgIdentity();
    deps.restartCloudRegistration();
    deps.onApiKeyChanged();
    return deps.apiKeyStore.getStatus();
  });

  ipcMainLike.handle(ApiKeyIpcChannel.ClearApiKey, (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    deps.cancelManagedOnboardingForUserChange("the API key was cleared");
    deps.apiKeyStore.clearApiKey();
    deps.warmTelemetryOrgIdentity();
    deps.restartCloudRegistration();
    deps.onApiKeyChanged();
    return deps.apiKeyStore.getStatus();
  });

  ipcMainLike.handle(ApiKeyIpcChannel.GetAdminKeyStatuses, () =>
    deps.costReconciliation.getAdminKeyStatuses()
  );

  ipcMainLike.handle(ApiKeyIpcChannel.SetAdminKey, (event, payload) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    const { vendor, key } = parseSetAdminKeyPayload(payload);
    return deps.costReconciliation.setAdminKey(vendor, key);
  });

  ipcMainLike.handle(ApiKeyIpcChannel.ClearAdminKey, (event, vendor) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    return deps.costReconciliation.clearAdminKey(parseAdminKeyVendor(vendor));
  });
}

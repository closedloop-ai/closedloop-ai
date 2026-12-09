import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { shell } from "electron";
import { z } from "zod";
import { CLI_BINARY_TOOLS } from "../../shared/cli-binary-tools.js";
import {
  normalizeDataSyncLevel,
  syncObservabilityTierToDataSyncLevel,
} from "../../shared/data-sync-level.js";
import { DesktopRendererEventChannel } from "../../shared/desktop-renderer-event-channel.js";
import { OnboardingIpcChannel } from "../../shared/onboarding-ipc-channel.js";
import {
  SANDBOX_REQUIRED_MESSAGE,
  SANDBOX_RISKY_ROOT_MESSAGE,
} from "../../shared/sandbox-messages.js";
import {
  isRiskyAllowedDirectory,
  normalizeScopePath,
} from "../../shared/sandbox-policy.js";
import { normalizeSyncObservabilityTier } from "../../shared/sync-observability-tier.js";
import { ONBOARDING_WIZARD_PATH } from "../onboarding/onboarding-popup.js";
import type { DesktopOnboardingState } from "../onboarding/onboarding-state.js";
import type { ApiKeyStore } from "../settings/api-key-store.js";
import { isAllowedExternalUrl } from "../settings/external-url-allowlist.js";
import {
  normalizeAndValidateOrigin,
  normalizeWebAppOrigin,
} from "../settings/origin-policy.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { Observability } from "../telemetry/observability.js";
import type { BinaryPathPatch, CliBinaryTool } from "./binary-paths-ipc.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";
import { normalizeClosedloopApiKey } from "./profile-config-ipc.js";
import {
  applySyncConsent,
  readSyncConsentRecord,
  type SyncConsentApplyDeps,
} from "./sync-consent-apply.js";

export const DESKTOP_SYNC_CONSENT_CHANGED_CHANNEL =
  DesktopRendererEventChannel.SyncConsentChanged;

const onboardingBinaryPathShape = Object.fromEntries(
  CLI_BINARY_TOOLS.map((tool) => [tool, z.string().optional()])
) as Record<CliBinaryTool, z.ZodOptional<z.ZodString>>;

const completeOnboardingPayloadSchema = z.object({
  apiOrigin: z.string().optional(),
  webAppOrigin: z.string(),
  sandboxBaseDirectory: z.string(),
  apiKey: z.string().optional(),
  onboardingAttemptId: z.string().optional(),
  bootstrapToken: z.string().optional(),
  binaryPaths: z.object(onboardingBinaryPathShape).optional(),
});

type CompleteOnboardingPayload = z.infer<
  typeof completeOnboardingPayloadSchema
>;

type IpcMainLike = {
  handle: (
    channel: OnboardingIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

type OnboardingIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  settingsStore: SettingsStore;
  apiKeyStore: ApiKeyStore;
  getOnboardingState: () => DesktopOnboardingState;
  cancelManagedOnboardingForUserChange: (reason: string) => void;
  persistActiveProfileKey: (
    apiKey: string,
    provenance: "USER_CREATED" | "DESKTOP_MANAGED"
  ) => void;
  warmTelemetryOrgIdentity: () => void;
  applyBinaryPathPatch: (patch: BinaryPathPatch) => void;
  restartCloudRegistration: () => void;
  startDeviceOnboarding: (
    webAppOrigin?: string
  ) => Promise<{ status: "approved" | "pending"; verificationUrl?: string }>;
  onSyncObservabilityTierChanged?: () => void;
  sendToRenderer?: (channel: string, ...args: unknown[]) => void;
  applyDataSyncLevel: (level: DataSyncLevel) => void;
  getSessionOrganizationId: () => string | null;
  onSessionAnalysisAgreed: () => void;
};

function resolveOptionalOrigin(value: string | undefined): string | undefined {
  return typeof value === "string" && value.trim()
    ? normalizeAndValidateOrigin(value)
    : undefined;
}

function resolveOnboardingApiKey(payload: CompleteOnboardingPayload): string {
  const trimmedApiKey =
    typeof payload.apiKey === "string" ? payload.apiKey.trim() : "";
  if (trimmedApiKey) {
    normalizeClosedloopApiKey(trimmedApiKey);
    return trimmedApiKey;
  }
  const onboardingAttemptId =
    typeof payload.onboardingAttemptId === "string"
      ? payload.onboardingAttemptId.trim()
      : "";
  if (onboardingAttemptId) {
    throw new Error(
      "Automated onboarding must start from the installer handoff file."
    );
  }
  return "";
}

function buildBinaryPathPatch(
  binaryPaths: Partial<Record<CliBinaryTool, string>>
): BinaryPathPatch {
  const patch: BinaryPathPatch = {};
  for (const key of CLI_BINARY_TOOLS) {
    const value = binaryPaths[key];
    if (typeof value === "string" && value.trim()) {
      patch[key] = value.trim();
    }
  }
  return patch;
}

export function registerOnboardingIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: OnboardingIpcDeps
): void {
  const notifySyncConsentChanged = () => {
    deps.onSyncObservabilityTierChanged?.();
    deps.sendToRenderer?.(
      DESKTOP_SYNC_CONSENT_CHANGED_CHANNEL,
      readSyncConsentRecord(syncConsentDeps(deps))
    );
  };
  ipcMainLike.handle(OnboardingIpcChannel.GetOnboardingState, (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    return deps.getOnboardingState();
  });
  ipcMainLike.handle(OnboardingIpcChannel.MarkDashboardWelcomeSeen, (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    deps.settingsStore.setDashboardWelcomeSeen(true);
    return { ok: true };
  });
  ipcMainLike.handle(
    OnboardingIpcChannel.CompleteOnboarding,
    (event, rawPayload) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      if (deps.settingsStore.getSignOutCleanupState().isPending()) {
        throw new Error("onboarding is unavailable during sign-out cleanup");
      }
      const payload = completeOnboardingPayloadSchema.parse(rawPayload);
      const apiOrigin = resolveOptionalOrigin(payload.apiOrigin);
      const webAppOrigin = normalizeWebAppOrigin(payload.webAppOrigin);
      const sandboxBaseDirectory = normalizeScopePath(
        payload.sandboxBaseDirectory
      );
      if (!sandboxBaseDirectory) {
        throw new Error(SANDBOX_REQUIRED_MESSAGE);
      }
      if (isRiskyAllowedDirectory(sandboxBaseDirectory)) {
        throw new Error(SANDBOX_RISKY_ROOT_MESSAGE);
      }

      const trimmedApiKey = resolveOnboardingApiKey(payload);
      deps.cancelManagedOnboardingForUserChange("manual onboarding completed");
      deps.settingsStore.update({
        ...(apiOrigin === undefined ? {} : { apiOrigin }),
        webAppOrigin,
        sandboxBaseDirectory,
        onboardingCompleted: true,
      });
      if (trimmedApiKey) {
        deps.apiKeyStore.setApiKey(trimmedApiKey, "USER_CREATED");
        deps.persistActiveProfileKey(trimmedApiKey, "USER_CREATED");
      }
      deps.warmTelemetryOrgIdentity();

      if (payload.binaryPaths) {
        const patch = buildBinaryPathPatch(payload.binaryPaths);
        if (Object.keys(patch).length > 0) {
          deps.applyBinaryPathPatch(patch);
        }
      }

      deps.restartCloudRegistration();
      return deps.getOnboardingState();
    }
  );
  ipcMainLike.handle(
    OnboardingIpcChannel.StartDeviceOnboarding,
    (event, rawPayload) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      const payload = rawPayload as { webAppOrigin?: string } | undefined;
      return deps.startDeviceOnboarding(payload?.webAppOrigin);
    }
  );
  ipcMainLike.handle(
    OnboardingIpcChannel.DismissOnboardingPopup,
    (event, rawPayload) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      const payload = rawPayload as { permanent?: boolean } | undefined;
      const permanent = payload?.permanent === true;
      if (permanent) {
        deps.settingsStore.setOnboardingPopupDismissedPermanent(true);
        Observability.onboardingPopupDismissedPermanent();
      } else {
        Observability.onboardingPopupDismissedSession();
      }
      return { permanent };
    }
  );
  ipcMainLike.handle(OnboardingIpcChannel.OnboardingPopupCta, async (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    Observability.onboardingPopupCtaClicked();
    const webAppOrigin = deps.settingsStore.getWebAppOrigin();
    const targetUrl = new URL(ONBOARDING_WIZARD_PATH, webAppOrigin).toString();
    if (!isAllowedExternalUrl(targetUrl)) {
      throw new Error("Refusing to open untrusted onboarding URL");
    }
    await shell.openExternal(targetUrl);
    return { opened: targetUrl };
  });
  ipcMainLike.handle(
    OnboardingIpcChannel.SetSyncObservabilityTier,
    (event, rawTier) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      const tier = normalizeSyncObservabilityTier(rawTier);
      applySyncConsent(syncConsentDeps(deps, notifySyncConsentChanged), {
        level: syncObservabilityTierToDataSyncLevel(tier),
      });
      return { tier };
    }
  );
  ipcMainLike.handle(OnboardingIpcChannel.GetDataSyncLevel, (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    return { level: deps.settingsStore.getDataSyncLevel() };
  });
  ipcMainLike.handle(
    OnboardingIpcChannel.SetDataSyncLevel,
    (event, rawLevel) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      const level = normalizeDataSyncLevel(rawLevel);
      const committed = applySyncConsent(
        syncConsentDeps(deps, notifySyncConsentChanged),
        { level }
      );
      return { level: committed.level };
    }
  );
  ipcMainLike.handle(OnboardingIpcChannel.GetSyncConsentRecord, (event) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    return readSyncConsentRecord(syncConsentDeps(deps));
  });
  ipcMainLike.handle(
    OnboardingIpcChannel.RecordSyncConsent,
    (event, rawPayload) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      return applySyncConsent(
        syncConsentDeps(deps, notifySyncConsentChanged),
        rawPayload
      );
    }
  );
  ipcMainLike.handle(
    OnboardingIpcChannel.RecordSessionAnalysisAgreement,
    (event) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      deps.settingsStore.recordSessionAnalysisAgreement();
      deps.onSessionAnalysisAgreed();
      return { ok: true };
    }
  );
}

function syncConsentDeps(
  deps: OnboardingIpcDeps,
  onSyncObservabilityTierChanged?: () => void
): SyncConsentApplyDeps {
  return {
    applyDataSyncLevel: deps.applyDataSyncLevel,
    clearSyncObservabilityTier: () =>
      deps.settingsStore.clearSyncObservabilityTier(),
    getSyncConsentOrganizationId: () =>
      deps.settingsStore.getSyncConsentOrganizationId(),
    getSessionOrganizationId: () => deps.getSessionOrganizationId(),
    getSyncObservabilityTier: () =>
      deps.settingsStore.getSyncObservabilityTier(),
    hasSyncConsentOrganizationBinding: () =>
      deps.settingsStore.hasSyncConsentOrganizationBinding(),
    onSyncObservabilityTierChanged,
    setSyncConsentOrganizationId: (organizationId) =>
      deps.settingsStore.setSyncConsentOrganizationId(organizationId),
  };
}

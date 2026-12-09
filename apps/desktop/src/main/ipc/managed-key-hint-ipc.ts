import type { ManagedKeyHintState } from "../../shared/contracts.js";
import { ManagedKeyHintIpcChannel } from "../../shared/managed-key-hint-ipc-channel.js";
import type { ApiKeyStore } from "../settings/api-key-store.js";
import { shouldShowManagedKeyHint } from "../settings/saved-config.js";
import type { SettingsStore } from "../settings/settings-store.js";

type IpcMainLike = {
  handle: (
    channel: ManagedKeyHintIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

type ManagedKeyHintIpcDeps = {
  apiKeyStore: ApiKeyStore;
  settingsStore: SettingsStore;
};

function buildDismissState(apiKeyStore: ApiKeyStore): {
  dismissedAt: string;
  lastSeenProvenance: "DESKTOP_MANAGED" | "USER_CREATED";
} {
  const provenance = apiKeyStore.getApiKeyProvenance() ?? "USER_CREATED";
  return {
    dismissedAt: new Date().toISOString(),
    lastSeenProvenance: provenance,
  };
}

export function registerManagedKeyHintIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: ManagedKeyHintIpcDeps
): void {
  ipcMainLike.handle(
    ManagedKeyHintIpcChannel.GetManagedKeyHintState,
    (): ManagedKeyHintState => {
      try {
        const provenance = deps.apiKeyStore.getApiKeyProvenance();
        const dismissedAt = deps.settingsStore.getManagedKeyHintDismissedAt();
        const lastSeenProvenance =
          deps.settingsStore.getManagedKeyHintLastSeenProvenance();
        const shouldShow = shouldShowManagedKeyHint(
          provenance,
          dismissedAt,
          lastSeenProvenance
        );
        return { provenance, shouldShow };
      } catch {
        return { shouldShow: false, provenance: null };
      }
    }
  );
  ipcMainLike.handle(
    ManagedKeyHintIpcChannel.DismissManagedKeyHint,
    (): { success: boolean } => {
      try {
        const { dismissedAt, lastSeenProvenance } = buildDismissState(
          deps.apiKeyStore
        );
        deps.settingsStore.setManagedKeyHintDismissedAt(dismissedAt);
        deps.settingsStore.setManagedKeyHintLastSeenProvenance(
          lastSeenProvenance
        );
        return { success: true };
      } catch {
        return { success: false };
      }
    }
  );
}

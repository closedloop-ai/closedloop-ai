import { wireAuthSessionLaneRecovery } from "../main/agent-sync/auth-session-lane-recovery.js";
import type { DesktopSyncLanes } from "../main/agent-sync/desktop-sync-lane-composition.js";
import { refreshDesktopSyncWriteLanes } from "../main/agent-sync/desktop-sync-lane-composition.js";
import { createAuthSessionLaneKicks } from "../main/agent-sync/sync-lane-kicks.js";
import { reconcileDesktopAccountChange } from "../main/session/desktop-account-lifecycle.js";
import { clearOrgDirectoryCache } from "../main/session/org-directory-cache.js";
import type { TranscriptSyncService } from "../main/transcript-sync/transcript-sync-service.js";
import type { DesktopAuthState } from "../shared/contracts.js";
import type { DaemonCloudIdentity } from "./daemon-cloud.js";
import type { DaemonSessionRuntime } from "./daemon-session-runtime.js";

export function followDaemonAccount(input: {
  session: DaemonSessionRuntime;
  cloud: DaemonCloudIdentity;
  lanes: DesktopSyncLanes;
  getTranscriptSync: () => TranscriptSyncService | null;
  followFeatureFlags: (state: DesktopAuthState) => void;
  resetObservability: () => void;
  isCloudEnabled: () => boolean;
  isShuttingDown: () => boolean;
}): () => void {
  const { manager } = input.session;
  const { registrar, sessionSyncIdentity } = input.cloud;
  const recovery = wireAuthSessionLaneRecovery({
    isShuttingDown: input.isShuttingDown,
    getAccountIdentity: () => manager.getIdentity(),
    laneKicks: createAuthSessionLaneKicks({
      agentSessionSync: input.lanes.agentSessionSync,
      getTranscriptSync: input.getTranscriptSync,
    }),
  });
  let lastAdmissionKey: string | null = null;
  return manager.subscribe((state) => {
    const admission = manager.getAccountAdmission();
    const admissionKey = admission
      ? `${admission.organizationId}\u0000${admission.userId}\u0000${admission.generation}`
      : null;
    if (admissionKey !== lastAdmissionKey) {
      lastAdmissionKey = admissionKey;
      reconcileDesktopAccountChange(admission, {
        clearOrgDirectory: clearOrgDirectoryCache,
        stopCloud: () => registrar.stop(),
        realtime: { stop: () => undefined, reconcileAccount: () => undefined },
        forgetSessionSyncIdentity: () => sessionSyncIdentity.forget(),
        mayRestartCloud: input.isCloudEnabled,
        restartCloud: () => {
          refreshDesktopSyncWriteLanes(input.lanes);
          registrar.restart();
        },
      });
    }
    input.followFeatureFlags(state);
    recovery.onAuthSessionChange();
    input.lanes.agentSessionSync.refresh();
    input.resetObservability();
  });
}

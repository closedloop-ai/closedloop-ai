import { createAttributionService } from "../attribution/attribution-service.js";
import type { DesktopSyncLaneDepsParams } from "./desktop-sync-lane-deps.js";

export function composeAttributionService(
  dataDir: string,
  params: DesktopSyncLaneDepsParams,
  maySync: () => boolean
) {
  return createAttributionService({
    dataDir,
    getAccessToken: () => params.desktopSessionManager.getAccessToken(),
    getApiOrigin: () => params.settings.getApiOrigin(),
    getIdentity: () => params.desktopSessionManager.getIdentity(),
    getTarget: () => params.sessionSyncIdentity.computeTargetId(),
    getSource: () => params.getDashboardRuntime()?.syncSource ?? null,
    maySync: () => maySync() && params.syncEgressGate.sessionMetadataAllowed(),
    getConsent: () => params.settings.getDataSyncLevel(),
    serverSupportsAttribution: () =>
      params.getServerCapabilities().attributionV1 === true,
  });
}

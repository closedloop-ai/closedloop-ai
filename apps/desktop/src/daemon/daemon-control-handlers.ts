import type { SettingsStore } from "../main/settings/settings-store.js";
import type { DaemonCaptureSlot } from "./daemon-capture.js";
import type { DaemonLanes } from "./daemon-cloud.js";
import {
  DaemonControlCommand,
  DaemonControlError,
  type DaemonControlReply,
  type DaemonControlRequest,
  type DaemonStatus,
} from "./daemon-control-protocol.js";
import type { DaemonControlHandler } from "./daemon-control-server.js";
import type { DaemonPauseMarker } from "./daemon-pause-marker.js";

export type DaemonControlDeps = {
  settings: Pick<SettingsStore, "recordSessionAnalysisAgreement">;
  slot: DaemonCaptureSlot;
  lanes: Pick<DaemonLanes, "applyConsent" | "setCloudConnection">;
  pauseMarker: Pick<DaemonPauseMarker, "set" | "clear">;
  isSignedIn: () => boolean;
  reconcileConsent: () => void;
  reloadSession: () => Promise<void>;
  requestShutdown: () => void;
  readStatus: () => DaemonStatus;
};

export function createDaemonControlHandler(
  deps: DaemonControlDeps
): DaemonControlHandler {
  return async (request) => {
    const error = await runCommand(request, deps);
    return error === null
      ? { ok: true, status: deps.readStatus() }
      : ({ ok: false, error } satisfies DaemonControlReply);
  };
}

async function runCommand(
  request: DaemonControlRequest,
  deps: DaemonControlDeps
): Promise<DaemonControlError | null> {
  switch (request.command) {
    case DaemonControlCommand.Status:
      return null;
    case DaemonControlCommand.RecordConsent:
      return recordConsent(request.level, deps);
    case DaemonControlCommand.Pause:
      await setPaused(true, deps);
      return null;
    case DaemonControlCommand.Resume:
      await setPaused(false, deps);
      return null;
    case DaemonControlCommand.ReloadSession:
      await deps.reloadSession();
      if (deps.isSignedIn()) {
        await setPaused(false, deps);
      }
      return null;
    case DaemonControlCommand.Shutdown:
      deps.pauseMarker.clear();
      deps.lanes.setCloudConnection(false);
      deps.requestShutdown();
      return null;
    default:
      return assertNever(request);
  }
}

function recordConsent(
  level: Extract<
    DaemonControlRequest,
    { command: typeof DaemonControlCommand.RecordConsent }
  >["level"],
  deps: DaemonControlDeps
): DaemonControlError | null {
  if (level !== undefined && !deps.isSignedIn()) {
    return DaemonControlError.NotSignedIn;
  }
  deps.settings.recordSessionAnalysisAgreement();
  deps.reconcileConsent();
  if (level !== undefined) {
    deps.lanes.applyConsent(level);
  }
  return null;
}

async function setPaused(
  paused: boolean,
  deps: DaemonControlDeps
): Promise<void> {
  const { slot } = deps;
  slot.importPaused = paused;
  slot.core?.setImportPaused(paused);
  if (paused) {
    deps.pauseMarker.set();
    deps.lanes.setCloudConnection(false);
    await slot.core?.setCollectionHeld(true);
    return;
  }
  await slot.core?.setCollectionHeld(false);
  deps.lanes.setCloudConnection(true);
  deps.pauseMarker.clear();
}

function assertNever(value: never): never {
  throw new Error(`Unhandled control command: ${JSON.stringify(value)}`);
}

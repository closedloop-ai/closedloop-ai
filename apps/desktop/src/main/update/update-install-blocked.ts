import { PACKAGED_UPDATE_INSTALL_BLOCKED_BANNER_MESSAGE } from "../../shared/packaged-update-install-blocked-reason.js";

export function isAppTranslocated(platform: string, execPath: string): boolean {
  return platform === "darwin" && execPath.includes("/AppTranslocation/");
}

export function isReadOnlyVolumeUpdateError(message: string): boolean {
  return message.toLowerCase().includes("read-only volume");
}

export const UPDATE_BLOCKED_DIALOG_TITLE = "Move Closedloop to finish updating";
export const UPDATE_BLOCKED_MOVE_BUTTON = "Move & Update";
export const UPDATE_BLOCKED_LATER_BUTTON = "Later";
export const UPDATE_BLOCKED_BANNER_MESSAGE =
  PACKAGED_UPDATE_INSTALL_BLOCKED_BANNER_MESSAGE;
export const UPDATE_BLOCKED_DIALOG_BODY =
  "Move Closedloop to the Applications folder and the latest version will install automatically. You won't need to do this again.";

export function formatUpdateBlockedBannerMessage(_version?: string): string {
  return UPDATE_BLOCKED_BANNER_MESSAGE;
}

export function formatUpdateBlockedDialogBody(_version?: string): string {
  return UPDATE_BLOCKED_DIALOG_BODY;
}

export function formatUpdateBlockedManualStepsBody(version?: string): string {
  let body =
    "To update Closedloop:\n" +
    "1. Quit Closedloop\n" +
    "2. Drag Closedloop.app into your Applications folder\n" +
    "3. Relaunch it from Applications";
  if (version) {
    body += `\n\nVersion ${version} will then install automatically.`;
  }
  return body;
}

type UpdateCheckResultWithDownload = {
  downloadPromise?: Promise<unknown> | null;
} | null;

export function guardUpdateDownloadPromise(
  result: UpdateCheckResultWithDownload,
  log: (message: string) => void
): void {
  const downloadPromise = result?.downloadPromise;
  if (!downloadPromise) {
    return;
  }
  downloadPromise.catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    log(`Update download/staging failed (non-fatal): ${message}`);
  });
}

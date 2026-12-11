import pkg from "electron-updater";
import { FAKE_UPDATE_HANDOFF_MARKER } from "./fake-update-feed.js";

const { autoUpdater } = pkg;

export type FinishUpdateInstallDeps = {
  isFakeFeedActive: () => boolean;
  quit: () => void;
  log: (message: string) => void;
  writeHandoffMarker?: (marker: string) => void;
};

export function finishPackagedUpdateInstall(
  deps: FinishUpdateInstallDeps
): void {
  if (deps.isFakeFeedActive()) {
    deps.log(
      "fake-feed: skipping real quitAndInstall (unsigned); handoff complete"
    );
    const write =
      deps.writeHandoffMarker ??
      ((marker: string) => process.stdout.write(`${marker}\n`));
    write(FAKE_UPDATE_HANDOFF_MARKER);
    deps.quit();
    return;
  }
  deps.log("calling quitAndInstall(isSilent=true, isForceRunAfter=true)");
  autoUpdater.quitAndInstall(true, true);
}

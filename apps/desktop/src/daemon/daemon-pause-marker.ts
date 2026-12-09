import fs from "node:fs";
import path from "node:path";

const PAUSE_MARKER_NAME = "paused-cloud-off";

export type DaemonPauseMarker = {
  set(): void;
  clear(): void;
  take(): boolean;
};

export function openDaemonPauseMarker(dataDir: string): DaemonPauseMarker {
  const markerPath = path.join(dataDir, PAUSE_MARKER_NAME);
  const clear = () => fs.rmSync(markerPath, { force: true });
  return {
    set: () => fs.writeFileSync(markerPath, "", { mode: 0o600 }),
    clear,
    take: () => {
      const present = fs.existsSync(markerPath);
      clear();
      return present;
    },
  };
}

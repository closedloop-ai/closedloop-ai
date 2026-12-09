import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ElectronApplication } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const RECORDER_KEY = "__clE2eWindowShowRecorder";

export const WINDOW_SHOW_REACHES_SCREEN = process.platform === "linux";

export function windowShowRecorderLaunchArgs(enabled: boolean): string[] {
  return enabled
    ? ["-r", path.join(__dirname, "window-show-recorder-preload.cjs")]
    : [];
}

export function windowShowRecorderEnv(
  enabled: boolean
): Record<string, string> {
  if (!enabled) {
    return {};
  }
  return {
    CL_E2E_WINDOW_SHOW_RECORDER: WINDOW_SHOW_REACHES_SCREEN
      ? "passthrough"
      : "record",
  };
}

export function readRecordedWindowShows(
  app: ElectronApplication
): Promise<number> {
  return app.evaluate((_electron, key) => {
    const recorder: { shows: number } | undefined = Reflect.get(
      globalThis,
      key
    );
    if (!recorder) {
      throw new Error("the window show recorder preload was never installed");
    }
    return recorder.shows;
  }, RECORDER_KEY);
}

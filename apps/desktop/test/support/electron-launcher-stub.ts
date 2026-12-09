import { type ChildProcess, spawn } from "node:child_process";
import type { ElectronApplication, Page } from "@playwright/test";
import type { ElectronLauncher } from "../e2e/helpers/desktop-app.js";

type LaunchOptions = Parameters<ElectronLauncher>[0];

export function succeedingElectronLauncher(
  spawned: ChildProcess[],
  onLaunch?: (options: LaunchOptions) => void
): ElectronLauncher {
  return async (options) => {
    onLaunch?.(options);
    const child = spawn(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)"],
      {
        stdio: "ignore",
      }
    );
    spawned.push(child);
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve);
      child.once("error", reject);
    });
    return {
      close: async () => {},
      process: () => child,
      firstWindow: async () =>
        ({
          evaluate: async () => undefined,
          on: () => {},
          waitForLoadState: async () => {},
        }) as unknown as Page,
    } as ElectronApplication;
  };
}

import type { ElectronApplication } from "@playwright/test";
import { z } from "zod";
import { evaluateElectronSynchronously } from "./evaluate-electron-synchronously.js";

export async function installOpenExternalSpy(
  app: ElectronApplication
): Promise<void> {
  await evaluateElectronSynchronously(
    app,
    ({ shell }) => {
      const opened: string[] = [];
      (
        globalThis as unknown as { __openedExternalUrls: string[] }
      ).__openedExternalUrls = opened;
      shell.openExternal = (url: string) => {
        opened.push(url);
        return Promise.resolve();
      };
    },
    undefined,
    z.undefined()
  );
}

export function openedUrls(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(
    () =>
      (globalThis as unknown as { __openedExternalUrls?: string[] })
        .__openedExternalUrls ?? []
  );
}

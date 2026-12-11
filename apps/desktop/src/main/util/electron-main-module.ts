import { createRequire } from "node:module";
import type { App } from "electron";
import { z } from "zod";

const requireAtRuntime = createRequire(import.meta.url);

export type ElectronAppLike = Pick<App, "getPath" | "isPackaged">;

const electronAppSchema = z.custom<ElectronAppLike>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, "getPath") === "function" &&
    typeof Reflect.get(value, "isPackaged") === "boolean"
);

const electronAppModuleSchema = z.object({ app: electronAppSchema });

export function loadElectronMainModule(): unknown {
  if (process.versions.electron === undefined) {
    return undefined;
  }
  try {
    return requireAtRuntime("electron");
  } catch {
    return undefined;
  }
}

export function getElectronApp(ownerName: string): ElectronAppLike {
  const parsed = electronAppModuleSchema.safeParse(loadElectronMainModule());
  if (!parsed.success) {
    throw new Error(`${ownerName} requires the Electron main process`);
  }
  return parsed.data.app;
}

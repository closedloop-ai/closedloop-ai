import type { ForkOptions, UtilityProcess } from "electron";
import { z } from "zod";
import { loadElectronMainModule } from "../util/electron-main-module.js";

type ElectronUtilityProcessApi = {
  fork(
    modulePath: string,
    args?: string[],
    options?: ForkOptions
  ): UtilityProcess;
};

const electronUtilityProcessSchema = z.custom<ElectronUtilityProcessApi>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, "fork") === "function"
);

const electronModuleSchema = z.object({
  utilityProcess: electronUtilityProcessSchema,
});

export function forkElectronUtilityProcess(
  modulePath: string,
  args: string[],
  options: ForkOptions
): UtilityProcess {
  return resolveElectronUtilityProcess().fork(modulePath, args, options);
}

function resolveElectronUtilityProcess(): ElectronUtilityProcessApi {
  const parsed = electronModuleSchema.safeParse(loadElectronMainModule());
  if (!parsed.success) {
    throw new Error(
      "utilityProcess.fork requires the Electron main process; pass a fork such as forkNodeUtilityProcess under plain Node"
    );
  }
  return parsed.data.utilityProcess;
}

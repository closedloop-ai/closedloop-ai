import path from "node:path";
import { z } from "zod";
import type { ServiceCommandRunner } from "./service-command.js";
import {
  requireSuccess,
  type ServiceManager,
  ServiceManagerKind,
  type ServiceState,
} from "./service-manager.js";

const FORMULA_NAME = "closedloop";

const serviceInfoSchema = z.array(
  z.object({
    running: z.boolean(),
    loaded: z.boolean(),
    registered: z.boolean().optional(),
    pid: z.number().nullable().optional(),
  })
);

export function createHomebrewServiceManager(input: {
  homebrewPrefix: string;
  run: ServiceCommandRunner;
}): ServiceManager {
  const brew = path.join(input.homebrewPrefix, "bin", "brew");
  const read = async (): Promise<ServiceState> => {
    const result = await input.run(brew, [
      "services",
      "info",
      FORMULA_NAME,
      "--json",
    ]);
    requireSuccess("brew services info", result);
    const [info] = serviceInfoSchema.parse(JSON.parse(result.stdout));
    return {
      kind: ServiceManagerKind.Homebrew,
      installed: (info?.registered ?? info?.loaded) === true,
      running: info?.running === true,
      pid: info?.pid ?? null,
    };
  };
  return {
    kind: ServiceManagerKind.Homebrew,
    read,
    ensureRunning: async () => {
      requireSuccess(
        "brew services start",
        await input.run(brew, ["services", "start", FORMULA_NAME])
      );
    },
    stop: async () => {
      const state = await read();
      if (state.installed || state.running) {
        requireSuccess(
          "brew services stop",
          await input.run(brew, ["services", "stop", FORMULA_NAME])
        );
      }
    },
  };
}

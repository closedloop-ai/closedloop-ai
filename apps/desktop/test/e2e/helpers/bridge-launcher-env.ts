import { withoutTracerPreload } from "@repo/vitest-config/tracer-preload-tokens.mjs";
import { isolatedHarnessHomes } from "../../helpers/isolated-harness-homes";

export function launcherEnv(root: string): NodeJS.ProcessEnv {
  return withoutTracerPreload({
    ...process.env,
    ...isolatedHarnessHomes(root),
  });
}

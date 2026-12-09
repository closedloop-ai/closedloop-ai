import { createUnrecognizedEntrypointReporter } from "@repo/lib/session-trace/headless-entrypoint-drift";
import type { NormalizedSession } from "../types.js";

const reporter = createUnrecognizedEntrypointReporter();

export function reportUnrecognizedEntrypoints(
  sessions: readonly NormalizedSession[],
  log: (message: string) => void
): void {
  for (const session of sessions) {
    const line = reporter.note(session.entrypoint);
    if (line !== undefined) {
      log(line);
    }
  }
}

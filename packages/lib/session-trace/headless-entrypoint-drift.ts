import { renderDiagnosticName } from "../diagnostics/log-safe-text";
import { redactSecrets } from "../security/redact-secrets";
import { classifyEntrypoint, EntrypointClass } from "./headless";

export const MAX_REPORTED_UNRECOGNIZED_ENTRYPOINTS = 20;

export type UnrecognizedEntrypointReporter = {
  note(entrypoint: string | null | undefined): string | undefined;
};

export function createUnrecognizedEntrypointReporter(options?: {
  maxReported?: number;
}): UnrecognizedEntrypointReporter {
  const maxReported =
    options?.maxReported ?? MAX_REPORTED_UNRECOGNIZED_ENTRYPOINTS;
  const reported = new Set<string>();
  let overflowAnnounced = false;
  return {
    note(entrypoint) {
      if (typeof entrypoint !== "string" || entrypoint === "") {
        return;
      }
      if (
        classifyEntrypoint(entrypoint) !==
        EntrypointClass.UnrecognizedInteractive
      ) {
        return;
      }
      const rendered = renderDiagnosticName(redactSecrets(entrypoint));
      const key = rendered.toLowerCase();
      if (reported.has(key)) {
        return;
      }
      if (reported.size >= maxReported) {
        if (overflowAnnounced) {
          return;
        }
        overflowAnnounced = true;
        return `Unrecognized session entrypoints: past the ${maxReported}-value cap; further unrecognized values will not be reported`;
      }
      reported.add(key);
      return `Unrecognized session entrypoint ${rendered}: classified INTERACTIVE by default (no headless prefix or token matched). If this launcher is autonomous, its injected prompts are being counted as human turns`;
    },
  };
}

import type {
  Importer,
  ImportResult,
} from "../../dashboard/agent-dashboard-db-types.js";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import type { Harness, NormalizedSession } from "../types.js";
import { importSessionBounded } from "./bounded-import-session.js";

export async function importSessionForPass(
  options: SessionImportOptions
): Promise<ImportResult> {
  const { importer, session, harness, parsePolicy } = options;
  const result =
    options.boundMs === null
      ? await importer.importSession(session, harness, parsePolicy)
      : await importSessionBounded(
          importer,
          options.log,
          session,
          harness,
          options.source,
          options.boundMs,
          options.onTimedOut,
          options.onStarvedBehindAnotherWrite,
          parsePolicy
        );
  if (result.sealed) {
    options.onSessionSealed?.(session.sessionId);
  }
  return result;
}

type SessionImportOptions = {
  importer: Importer;
  log: (message: string) => void;
  session: NormalizedSession;
  harness: Harness;
  source: string;
  boundMs: number | null;
  onTimedOut: () => void;
  onStarvedBehindAnotherWrite: () => void;
  parsePolicy: ParsePolicy;
  onSessionSealed: ((sessionId: string) => void) | undefined;
};

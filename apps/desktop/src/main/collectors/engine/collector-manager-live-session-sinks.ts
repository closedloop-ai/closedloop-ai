import type { captureInvocationDefinitionEvidence } from "../../packs/definition-content-collector.js";
import { attachDefinitionGitProvenance } from "../../packs/definition-git-provenance.js";
import { genAiRequestTelemetry } from "../../telemetry/gen-ai-request-telemetry.js";
import {
  type Harness,
  HarnessImportMode,
  type NormalizedSession,
} from "../types.js";

export type LiveSessionSinkOptions = {
  session: NormalizedSession;
  harness: Harness;
  source: string;
  viaWatcher: boolean;
  lowDutyImport: boolean;
  generationIsCurrent: boolean;
  changedPaths: readonly string[] | undefined;
  onLiveTranscriptActivity?: (
    harness: Harness,
    externalSessionId: string,
    sourcePath: string,
    changedPaths?: readonly string[]
  ) => void;
  captureDefinitionEvidence: typeof captureInvocationDefinitionEvidence;
  attachGitProvenance?: typeof attachDefinitionGitProvenance;
  log: (message: string) => void;
};

export async function applyLiveSessionSinks(
  options: LiveSessionSinkOptions
): Promise<HarnessImportMode> {
  const { session, source } = options;
  const importMode =
    options.viaWatcher && !options.lowDutyImport
      ? HarnessImportMode.LiveWatcher
      : HarnessImportMode.Historical;
  session.importMode = importMode;
  if (importMode !== HarnessImportMode.LiveWatcher) {
    return importMode;
  }
  if (options.generationIsCurrent) {
    try {
      genAiRequestTelemetry.observeLiveSession(session, options.harness);
    } catch (error) {
      options.log(
        `gen_ai request telemetry sink failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    try {
      options.onLiveTranscriptActivity?.(
        options.harness,
        session.sessionId,
        source,
        options.changedPaths
      );
    } catch (error) {
      options.log(
        `transcript activity sink failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  const definitionEvidence = options.captureDefinitionEvidence(session, {
    importMode,
  });
  if (definitionEvidence.length > 0) {
    session.invocationDefinitionEvidence = await (
      options.attachGitProvenance ?? attachDefinitionGitProvenance
    )(definitionEvidence);
  }
  return importMode;
}

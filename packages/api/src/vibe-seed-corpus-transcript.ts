import { rewriteVibeCorpusText } from "./vibe-seed-corpus.ts";
import {
  shiftVibeCorpusInstants,
  type VibeCorpusTimeMap,
} from "./vibe-seed-corpus-time.ts";

const JSONL_EXTENSION = ".jsonl";

export function pickVibeCorpusMainTranscript(
  fileNames: readonly string[],
  externalSessionId: string
): string | null {
  const fileName = `${externalSessionId}${JSONL_EXTENSION}`;
  const matches = fileNames.filter(
    (name) => name === fileName || name.endsWith(`-${fileName}`)
  );
  if (matches.length > 1) {
    throw new Error(
      `golden dossier ${externalSessionId} has more than one main transcript: ${matches.join(", ")}`
    );
  }
  return matches[0] ?? null;
}

export function vibeCorpusTranscriptText(
  raw: string,
  timeMap: VibeCorpusTimeMap
): string {
  return shiftVibeCorpusInstants(rewriteVibeCorpusText(raw), timeMap);
}

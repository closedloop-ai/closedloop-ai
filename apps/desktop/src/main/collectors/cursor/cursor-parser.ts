import fs from "node:fs";
import readline from "node:readline";
import { parseCursorTranscript } from "@repo/lib/harness/cursor/parse-cursor";
import { effectiveParsePolicy } from "../../parse-policy/effective-parse-policy.js";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import { stampFileCreatedAt } from "../file-created-at.js";
import type { NormalizedSession } from "../types.js";
import { sessionIdFromTranscriptPath } from "./cursor-home.js";

export async function parseTranscriptFile(
  filePath: string,
  parsePolicy: ParsePolicy = effectiveParsePolicy()
): Promise<NormalizedSession | null> {
  const sessionId = sessionIdFromTranscriptPath(filePath);

  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: "utf8" }),
    crlfDelay: Number.POSITIVE_INFINITY,
  });

  const session = await parseCursorTranscript(rl, {
    sessionId,
    attributionEvidence: parsePolicy.attributionEvidence,
  });
  if (!session) {
    return null;
  }

  try {
    const fileStats = fs.statSync(filePath);
    session.fileModifiedAt = fileStats.mtimeMs;
    stampFileCreatedAt(session, fileStats);
  } catch {}

  return session;
}

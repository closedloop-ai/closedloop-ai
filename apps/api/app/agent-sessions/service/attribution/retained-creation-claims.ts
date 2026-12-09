import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import type { TranscriptFileDescriptor } from "@repo/api/src/types/desktop-transcripts";
import {
  type OperationClaim,
  OperationClaimSource,
} from "@repo/api/src/types/operation-claims";
import { extractOperationClaims } from "@repo/lib/attribution/extract-operation-claims";
import { parseClaudeTranscript } from "@repo/lib/harness/claude/parse-claude";
import { parseCodexRollout } from "@repo/lib/harness/codex/parse-codex";
import { Harness } from "@repo/lib/harness/types";
import { MAIN_FILE_KEY } from "../../transcript-availability";
import { transcriptReadService } from "../../transcript-read-service";

const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;

export async function readRetainedCreationClaims(
  organizationId: string,
  session: { artifactId: string; externalSessionId: string; harness: string }
): Promise<OperationClaim[]> {
  if (session.harness !== Harness.Codex && session.harness !== Harness.Claude) {
    throw new Error(
      "This harness does not retain supported operation evidence"
    );
  }
  const result = await transcriptReadService.findTranscriptAccess({
    id: session.artifactId,
    organizationId,
    fileKey: MAIN_FILE_KEY,
    requestedTargetOnly: true,
  });
  const main = result?.files.find((file) => file.fileKey === MAIN_FILE_KEY);
  if (
    !(
      main?.url &&
      main.rawSha256 &&
      main.byteSize !== null &&
      main.byteSize <= MAX_ARCHIVE_BYTES
    )
  ) {
    throw new Error(
      "Main archive is missing, unverified or exceeds the 128 MiB recovery bound"
    );
  }
  const lines = createInterface({
    input: Readable.from(verifiedBytes(main, main.url)),
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  const options = {
    sessionId: session.externalSessionId,
    attributionEvidence: true,
  };
  try {
    const parsed =
      session.harness === Harness.Codex
        ? await parseCodexRollout(lines, options)
        : await parseClaudeTranscript(lines, options);
    if (!parsed) {
      throw new Error("Main archive contained no parseable session");
    }
    const { claims } = await extractOperationClaims(parsed, session.harness);
    return claims.filter(
      (claim) =>
        claim.source === OperationClaimSource.ClosedloopMcp &&
        claim.operationKind === OperationKind.Create
    );
  } finally {
    lines.close();
  }
}

async function* verifiedBytes(
  file: TranscriptFileDescriptor,
  url: string
): AsyncGenerator<Uint8Array> {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!(response.ok && response.body)) {
    throw new Error(`Archive read failed (HTTP ${response.status})`);
  }
  const reader = response.body.getReader();
  let bytes = 0;
  const hash = createHash("sha256");
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      bytes += chunk.value.byteLength;
      if (bytes > MAX_ARCHIVE_BYTES || bytes > (file.byteSize ?? 0)) {
        throw new Error("Archive changed during recovery");
      }
      hash.update(chunk.value);
      yield chunk.value;
    }
    if (
      bytes !== file.byteSize ||
      file.rawSha256?.toLowerCase() !== hash.digest("hex")
    ) {
      throw new Error("Archive bytes differ from the session's descriptor");
    }
  } finally {
    await reader.cancel();
  }
}

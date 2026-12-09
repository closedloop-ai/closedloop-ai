import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import { Harness } from "@repo/lib/harness/types";
import { REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES } from "@repo/lib/security/transcript-line-limits";
import { MAIN_TRANSCRIPT_FILE_KEY } from "../../lib/session-transcript-href";
import { createAgentSessionDetailFixture } from "./agent-session-detail-fixtures";

export const DOWNLOAD_FIXTURE_ID = "session-with-large-line";
export const DOWNLOAD_FIXTURE_URL = "https://s3.invalid/session/main.jsonl";

export const DOWNLOAD_FIXTURE_FILE = {
  fileKey: MAIN_TRANSCRIPT_FILE_KEY,
  availability: TranscriptAvailability.Available,
  url: DOWNLOAD_FIXTURE_URL,
  byteSize: 2 * REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES + 1024,
  rawSha256: "b".repeat(64),
  uploadedAt: "2026-07-09T12:05:00.000Z",
  lastObservedAt: "2026-07-09T12:05:00.000Z",
  permanentFailureReason: null,
};

export const DOWNLOAD_FIXTURE_SESSION = createAgentSessionDetailFixture({
  id: DOWNLOAD_FIXTURE_ID,
  harness: Harness.Claude,
  transcripts: [DOWNLOAD_FIXTURE_FILE],
});

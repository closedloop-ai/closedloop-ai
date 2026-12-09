import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import {
  compactMetadataForPreview,
  OMITTED_METADATA_KEYS,
} from "@repo/lib/agent-sessions/metadata-preview";
import { test } from "vitest";
import { parseCliEventFile } from "../src/main/collectors/copilot/copilot-parser.js";
import {
  createHistoricalParseWorkerParsedResponse,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import {
  Harness,
  type NormalizedSession,
} from "../src/main/collectors/types.js";
import { buildImportMetadata } from "../src/main/database/import-metadata-builders.js";
import { makeTempDir } from "./normalized-session-test-utils.js";

const EXPECTED_QUALITY = {
  totalLines: 3,
  malformedLines: 1,
  truncatedFinalLine: false,
} as const;

async function parseCorruptedCopilotSession(): Promise<NormalizedSession> {
  const filePath = path.join(
    makeTempDir("copilot-quality-propagation-"),
    "events.jsonl"
  );
  writeFileSync(
    filePath,
    [
      JSON.stringify({
        type: "user_message",
        timestamp: "2026-03-09T16:00:00.000Z",
        payload: { text: "u1" },
      }),
      '{"type":"assistant_message","timestamp":"2026-03-09T16:00:30.000Z","payl',
      JSON.stringify({
        type: "assistant_message",
        timestamp: "2026-03-09T16:01:00.000Z",
        payload: { text: "a1" },
      }),
    ].join("\n"),
    "utf8"
  );
  const parsed = await parseCliEventFile(filePath, "propagation");
  if (parsed === null) {
    throw new Error("expected the corrupted CLI fixture to parse to a session");
  }
  return parsed;
}

test("a Copilot parseQuality survives into the persisted metadata blob the LOCAL reads serve", async () => {
  const session = await parseCorruptedCopilotSession();
  assert.deepEqual(session.parseQuality, EXPECTED_QUALITY);

  const stored = JSON.parse(buildImportMetadata(session, Harness.Copilot));
  assert.deepEqual(stored.parseQuality, EXPECTED_QUALITY);
});

test("a Copilot parseQuality survives the CLOUD sync metadata compaction", async () => {
  const session = await parseCorruptedCopilotSession();
  const stored = JSON.parse(buildImportMetadata(session, Harness.Copilot));

  const forCloud = compactMetadataForPreview(stored);
  assert.deepEqual(forCloud?.parseQuality, EXPECTED_QUALITY);
});

test("no metadata strip list drops parseQuality on either read", () => {
  assert.equal(OMITTED_METADATA_KEYS.has("parseQuality"), false);
});

test("a Copilot session carrying parseQuality passes the strict parse-worker boundary", async () => {
  const session = await parseCorruptedCopilotSession();

  const response = createHistoricalParseWorkerParsedResponse("req-1", [
    session,
  ]);
  const result = historicalParseWorkerResponseSchema.safeParse(response);
  assert.equal(result.success, true, "the strict boundary must accept it");
  assert.deepEqual(
    result.success && "sessions" in result.data
      ? result.data.sessions[0]?.parseQuality
      : undefined,
    EXPECTED_QUALITY
  );
});

test("an OLDER desktop payload with no parseQuality still crosses the boundary", () => {
  const legacy: NormalizedSession = {
    sessionId: "copilot-cli-legacy",
    name: "legacy",
    cwd: null,
    model: null,
    version: null,
    slug: null,
    gitBranch: null,
    startedAt: "2026-03-09T16:00:00.000Z",
    endedAt: "2026-03-09T16:01:00.000Z",
    teams: [],
    userMessages: 1,
    assistantMessages: 0,
    tokensByModel: {},
    messageTimestamps: [],
    toolUses: [],
    compactions: [],
    apiErrors: [],
    fileModifiedAt: null,
    turnDurations: [],
    entrypoint: "copilot",
    permissionMode: null,
    thinkingBlockCount: 0,
    toolResultErrors: [],
    usageExtras: {
      service_tiers: [],
      speeds: [],
      inference_geos: [],
      reasoning_output_tokens: 0,
      web_search_requests: 0,
    },
    messages: [],
    tokenSeries: [],
    diffStats: null,
    slashCommands: [],
    skills: [],
    hooks: [],
    artifacts: { prs: [], issues: [], repo: null },
    prLinks: [],
  };

  const response = createHistoricalParseWorkerParsedResponse("req-2", [legacy]);
  const result = historicalParseWorkerResponseSchema.safeParse(response);
  assert.equal(result.success, true);
  assert.equal(
    result.success && "sessions" in result.data
      ? result.data.sessions[0]?.parseQuality
      : "unreachable",
    undefined,
    "absent, not a fabricated zeroed signal"
  );
});

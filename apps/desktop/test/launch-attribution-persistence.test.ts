import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseClaudeTranscript } from "@repo/lib/harness/claude/parse-claude";
import { LaunchThreadSource } from "@repo/lib/harness/launch-attribution";
import { test } from "vitest";
import {
  HistoricalParseWorkerResponseType,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import {
  Harness,
  type NormalizedSession,
} from "../src/main/collectors/types.js";
import { buildImportMetadata } from "../src/main/database/import-metadata-builders.js";
import {
  makeSession,
  parsedSessions,
} from "./historical-parse-worker-response-support.js";

const FACET = {
  threadSource: LaunchThreadSource.Subagent,
  firstAttributedSkill: "cl-produce",
  observedSkillCount: 3,
  firstAttributedRecordIndex: 251,
  observedRecordCount: 381,
  promptSource: "typed",
  agentRole: "review-soul",
  agentNickname: "Leibniz",
  parentThreadId: "019ff86a-38b0-7cf3-8b8f-30db8edc9bc6",
  depth: 2,
} as const;

function sessionWithFacet(sessionId: string): NormalizedSession {
  return { ...makeSession(sessionId), harnessLaunchAttribution: { ...FACET } };
}

function workerResponse(sessions: NormalizedSession[]) {
  return historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "historical-parse-iss-7259",
    sessions,
  });
}

test("the worker .strict() boundary carries the whole launch-attribution facet through", () => {
  const sessions = parsedSessions(workerResponse([sessionWithFacet("wire")]));

  assert.deepEqual(sessions[0]?.harnessLaunchAttribution, { ...FACET });
});

test("a session that captured no attribution round-trips with no facet key at all", () => {
  const sessions = parsedSessions(workerResponse([makeSession("bare")]));

  assert.equal(sessions[0]?.harnessLaunchAttribution, undefined);
  assert.equal("harnessLaunchAttribution" in (sessions[0] ?? {}), false);
});

test("the boundary rejects a facet carrying a key it does not model", () => {
  const rogue = {
    ...makeSession("rogue"),
    harnessLaunchAttribution: { ...FACET, agentPath: "/root/secret_topic" },
  };

  assert.equal(workerResponse([rogue as NormalizedSession]).success, false);
});

test("the boundary rejects an unrecognised threadSource rather than persisting it", () => {
  const rogue = {
    ...makeSession("bad-source"),
    harnessLaunchAttribution: { threadSource: "orchestrator" },
  };

  assert.equal(
    workerResponse([rogue as unknown as NormalizedSession]).success,
    false
  );
});

test("a real frozen Claude transcript persists its attribution into the blob", async () => {
  const dossier = "4668508f-78d2-4a05-a83d-1f0344642c1f";
  const transcript = join(
    import.meta.dirname,
    "../../../packages/golden-sessions",
    dossier,
    "raw",
    `${dossier}.jsonl`
  );
  const lines = readFileSync(transcript, "utf8").split("\n").filter(Boolean);

  const session = await parseClaudeTranscript(lines, { sessionId: dossier });
  const metadata = JSON.parse(
    buildImportMetadata(session as NormalizedSession, Harness.Claude)
  );

  assert.deepEqual(metadata.harnessLaunchAttribution, {
    threadSource: LaunchThreadSource.Unstated,
    firstAttributedSkill: "apply-nightly-reviews",
    observedSkillCount: 2,
    firstAttributedRecordIndex: 18,
    observedRecordCount: 324,
    promptSource: "sdk",
  });
});

test("buildImportMetadata persists the facet verbatim into the session blob", () => {
  const metadata = JSON.parse(
    buildImportMetadata(sessionWithFacet("persist"), Harness.Claude)
  );

  assert.deepEqual(metadata.harnessLaunchAttribution, { ...FACET });
});

test("buildImportMetadata omits the key when nothing was captured", () => {
  const withFacet = JSON.parse(
    buildImportMetadata(sessionWithFacet("with"), Harness.Claude)
  );
  const without = JSON.parse(
    buildImportMetadata(makeSession("without"), Harness.Claude)
  );

  assert.equal("harnessLaunchAttribution" in without, false);
  const { harnessLaunchAttribution: _facet, ...withFacetRemoved } = withFacet;
  assert.deepEqual(
    Object.keys(withFacetRemoved).sort(),
    Object.keys(without).sort()
  );
});

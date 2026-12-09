import assert from "node:assert/strict";
import { test } from "vitest";
import {
  createHistoricalParseWorkerParsedResponse,
  HistoricalParseWorkerResponseType,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import { makeSession } from "./normalized-session-test-utils.js";

const ASSISTANT_TS = "2026-07-01T12:00:00.000Z";
const ERROR_TS = "2026-07-01T12:05:00.000Z";

test("worker stamps endedOnUnrecoveredError=true for a run whose last error trails its last assistant message", () => {
  const response = createHistoricalParseWorkerParsedResponse("req-1", [
    makeSession({
      sessionId: "failed-run",
      messages: [
        { role: "assistant", timestamp: ASSISTANT_TS, text: "before" },
      ],
      apiErrors: [
        { type: "overloaded_error", message: "boom", timestamp: ERROR_TS },
      ],
    }),
  ]);

  assert.equal(response.type, HistoricalParseWorkerResponseType.Parsed);
  if (response.type !== HistoricalParseWorkerResponseType.Parsed) {
    assert.fail("expected a parsed response");
  }
  assert.equal(response.sessions[0]?.endedOnUnrecoveredError, true);
});

test("worker stamps endedOnUnrecoveredError=false for a genuinely successful run", () => {
  const response = createHistoricalParseWorkerParsedResponse("req-2", [
    makeSession({
      sessionId: "ok-run",
      messages: [{ role: "assistant", timestamp: ASSISTANT_TS, text: "done" }],
      apiErrors: [],
    }),
  ]);

  assert.equal(response.type, HistoricalParseWorkerResponseType.Parsed);
  if (response.type !== HistoricalParseWorkerResponseType.Parsed) {
    assert.fail("expected a parsed response");
  }
  assert.equal(response.sessions[0]?.endedOnUnrecoveredError, false);
});

test("worker never downgrades a parser-set endedOnUnrecoveredError=true flag", () => {
  const response = createHistoricalParseWorkerParsedResponse("req-3", [
    makeSession({
      sessionId: "flagged-run",
      endedOnUnrecoveredError: true,
      messages: [
        { role: "assistant", timestamp: ASSISTANT_TS, text: "before" },
      ],
      apiErrors: [],
    }),
  ]);

  assert.equal(response.type, HistoricalParseWorkerResponseType.Parsed);
  if (response.type !== HistoricalParseWorkerResponseType.Parsed) {
    assert.fail("expected a parsed response");
  }
  assert.equal(response.sessions[0]?.endedOnUnrecoveredError, true);
});

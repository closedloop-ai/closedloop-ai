import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import { parseRolloutFile } from "../src/main/collectors/codex/codex-parser.js";
import { CODEX_UUID } from "./codex-rollout-fixture.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";

afterEach(cleanupTempDirs);

describe("Codex parser parse quality (FEA-2907)", () => {
  const codexLines: unknown[] = [
    {
      timestamp: "2026-05-18T10:00:00.000Z",
      type: "session_meta",
      payload: {
        id: CODEX_UUID,
        cwd: "/workspace/project",
        cli_version: "0.40.0",
      },
    },
    {
      timestamp: "2026-05-18T10:00:01.000Z",
      type: "turn_context",
      payload: { model: "gpt-5-codex", cwd: "/workspace/project" },
    },
    {
      timestamp: "2026-05-18T10:00:02.000Z",
      type: "event_msg",
      payload: { type: "user_message", message: "fix the bug" },
    },
    {
      timestamp: "2026-05-18T10:00:05.000Z",
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "on it" }],
      },
    },
    {
      timestamp: "2026-05-18T10:00:06.000Z",
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: {
            input_tokens: 1200,
            cached_input_tokens: 400,
            output_tokens: 300,
            reasoning_output_tokens: 50,
          },
        },
        turn_context: { model: "gpt-5-codex" },
      },
    },
  ];
  const validText = codexLines.map((line) => JSON.stringify(line)).join("\n");
  const truncatedLine =
    '{"timestamp":"2026-05-18T10:00:07.000Z","type":"event_msg';

  test("Codex parser reports a clean parse quality when all lines are valid", async () => {
    const dir = makeTempDir("codex-pq-clean-");
    const filePath = path.join(
      dir,
      `rollout-2026-05-18T10-00-00-${CODEX_UUID}.jsonl`
    );
    writeFileSync(filePath, `${validText}\n`, "utf8");

    const parsed = await parseRolloutFile(filePath, {
      mergeWorkflowJournalTokens: false,
    });
    assert.ok(parsed, "expected a parsed Codex rollout");
    assert.deepEqual(parsed.parseQuality, {
      totalLines: 5,
      malformedLines: 0,
      truncatedFinalLine: false,
    });
  });

  test("Codex parser flags a truncated final line as benign in parse quality (FEA-2907)", async () => {
    const dir = makeTempDir("codex-pq-truncated-");
    const filePath = path.join(
      dir,
      `rollout-2026-05-18T10-00-00-${CODEX_UUID}.jsonl`
    );
    writeFileSync(filePath, `${validText}\n${truncatedLine}\n`, "utf8");

    const parsed = await parseRolloutFile(filePath, {
      mergeWorkflowJournalTokens: false,
    });
    assert.ok(parsed, "expected a parsed Codex rollout");
    assert.deepEqual(parsed.tokensByModel["gpt-5-codex"], {
      input: 800,
      output: 300,
      cacheRead: 400,
      cacheWrite: 0,
    });
    assert.deepEqual(parsed.parseQuality, {
      totalLines: 6,
      malformedLines: 1,
      truncatedFinalLine: true,
    });
  });

  test("Codex parser flags mid-file corruption in parse quality (FEA-2907)", async () => {
    const dir = makeTempDir("codex-pq-corrupt-");
    const filePath = path.join(
      dir,
      `rollout-2026-05-18T10-00-00-${CODEX_UUID}.jsonl`
    );
    writeFileSync(
      filePath,
      `${validText}\n${truncatedLine}\n${validText}\n`,
      "utf8"
    );

    const parsed = await parseRolloutFile(filePath, {
      mergeWorkflowJournalTokens: false,
    });
    assert.ok(parsed, "expected a parsed Codex rollout");
    assert.equal(parsed.parseQuality?.totalLines, 11);
    assert.equal(parsed.parseQuality?.malformedLines, 1);
    assert.equal(parsed.parseQuality?.truncatedFinalLine, false);
    const midFileMalformed =
      (parsed.parseQuality?.malformedLines ?? 0) -
      (parsed.parseQuality?.truncatedFinalLine ? 1 : 0);
    assert.equal(midFileMalformed, 1);
  });

  const workflowUsageLine = JSON.stringify({
    type: "usage",
    model: "gpt-5-codex",
    tokens_input: 10,
    tokens_output: 5,
    session_id: "inner-agent-1",
  });

  test("Codex parser folds a corrupt workflow journal's malformed line into parent parse quality (FEA-2979)", async () => {
    const dir = makeTempDir("codex-pq-wf-corrupt-");
    const filePath = path.join(
      dir,
      `rollout-2026-05-18T10-00-00-${CODEX_UUID}.jsonl`
    );
    writeFileSync(filePath, `${validText}\n`, "utf8");
    writeFileSync(
      path.join(dir, "workflow-inner.jsonl"),
      `${workflowUsageLine}\n${truncatedLine}\n${workflowUsageLine}\n`,
      "utf8"
    );

    const parsed = await parseRolloutFile(filePath);
    assert.ok(parsed, "expected a parsed Codex rollout");
    assert.deepEqual(parsed.parseQuality, {
      totalLines: 8,
      malformedLines: 1,
      truncatedFinalLine: false,
      foldedChildMalformedLines: 1,
    });
    assert.deepEqual(parsed.tokensByModel["workflow-agent"], {
      input: 20,
      output: 10,
      cacheRead: 0,
      cacheWrite: 0,
    });
  });

  test("Codex parser discounts a truncated final line in a workflow journal (FEA-2979)", async () => {
    const dir = makeTempDir("codex-pq-wf-truncated-");
    const filePath = path.join(
      dir,
      `rollout-2026-05-18T10-00-00-${CODEX_UUID}.jsonl`
    );
    writeFileSync(filePath, `${validText}\n`, "utf8");
    writeFileSync(
      path.join(dir, "workflow-inner.jsonl"),
      `${workflowUsageLine}\n${truncatedLine}\n`,
      "utf8"
    );

    const parsed = await parseRolloutFile(filePath);
    assert.ok(parsed, "expected a parsed Codex rollout");
    assert.deepEqual(parsed.parseQuality, {
      totalLines: 7,
      malformedLines: 0,
      truncatedFinalLine: false,
      childTruncatedFinalLines: 1,
    });
  });
});

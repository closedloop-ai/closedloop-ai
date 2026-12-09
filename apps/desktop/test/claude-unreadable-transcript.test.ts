import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import { createClaudeCollector } from "../src/main/collectors/claude/claude-collector.js";
import { parseSessionFile } from "../src/main/collectors/claude/claude-parser.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";

afterEach(cleanupTempDirs);

const ENOENT_RE = /ENOENT/;
const UNREADABLE_RE = /EACCES|EPERM/;

const USER_LINE = JSON.stringify({
  type: "user",
  timestamp: "2024-03-09T16:00:00.000Z",
  cwd: "/workspace/project",
  message: { role: "user", content: "hello" },
});

describe("Claude parser — an unreadable transcript", () => {
  test("rejects rather than resolving null", async () => {
    const dir = makeTempDir("claude-unreadable-missing-");
    await assert.rejects(
      () => parseSessionFile(path.join(dir, "does-not-exist.jsonl")),
      ENOENT_RE
    );
  });

  test("a readable transcript with no timestamp still resolves null", async () => {
    const dir = makeTempDir("claude-unreadable-no-ts-");
    const file = path.join(dir, "no-timestamp.jsonl");
    writeFileSync(
      file,
      `${JSON.stringify({ type: "user", message: { role: "user", content: "hi" } })}\n`
    );
    assert.equal(await parseSessionFile(file), null);
  });

  test("the collector propagates the rejection instead of an empty session list", async () => {
    const dir = makeTempDir("claude-unreadable-collector-missing-");
    const collector = createClaudeCollector({ listSources: () => [] });
    await assert.rejects(
      () => collector.parse(path.join(dir, "does-not-exist.jsonl")),
      ENOENT_RE
    );
  });

  test("the collector still returns an empty list for a readable transcript with no timestamp", async () => {
    const dir = makeTempDir("claude-unreadable-collector-no-ts-");
    const file = path.join(dir, "no-timestamp.jsonl");
    writeFileSync(
      file,
      `${JSON.stringify({ type: "user", message: { role: "user", content: "hi" } })}\n`
    );
    const collector = createClaudeCollector({ listSources: () => [] });
    assert.deepEqual(await collector.parse(file), []);
  });

  test("a permission-denied transcript rejects, so it is retried rather than discarded", async () => {
    const dir = makeTempDir("claude-unreadable-locked-");
    const file = path.join(dir, "locked.jsonl");
    writeFileSync(file, `${USER_LINE}\n`);
    chmodSync(file, 0o000);
    try {
      await assert.rejects(() => parseSessionFile(file), UNREADABLE_RE);
    } finally {
      chmodSync(file, 0o600);
    }
  });
});

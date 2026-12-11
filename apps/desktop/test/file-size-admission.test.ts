import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, test, vi } from "vitest";
import { parseChatSessionFile } from "../src/main/collectors/copilot/copilot-parser.js";
import { extractTranscriptTokens } from "../src/main/database/transcript.js";

const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(
    tempDirs.map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "size-admission-"));
  tempDirs.push(dir);
  return dir;
}

test("extractTranscriptTokens skips a file over LARGE_FILE_SIZE_BYTES (200MB)", async () => {
  const dir = await tempDir();
  const big = path.join(dir, "huge.jsonl");
  await writeFile(big, "");
  await truncate(big, 300 * 1024 * 1024);
  assert.equal(extractTranscriptTokens(big), null);
});

test("extractTranscriptTokens still processes a normal small transcript", async () => {
  const dir = await tempDir();
  const small = path.join(dir, "small.jsonl");
  await writeFile(
    small,
    `${JSON.stringify({
      message: {
        model: "claude-test",
        usage: { input_tokens: 3, output_tokens: 5 },
      },
    })}\n`
  );
  const extract = extractTranscriptTokens(small);
  assert.notEqual(extract, null);
});

test("parseChatSessionFile skips a chat file over MAX_CHAT_FILE_BYTES (64MB)", async () => {
  const dir = await tempDir();
  const big = path.join(dir, "huge-chat.json");
  const validChat = JSON.stringify({
    sessionId: "huge-session",
    creationDate: 1_710_000_000_000,
    lastMessageDate: 1_710_000_060_000,
    requests: [
      {
        id: "req-1",
        timestamp: 1_710_000_000_000,
        message: { text: "hi" },
        response: { markdown: "hello" },
      },
    ],
  });
  await writeFile(big, validChat);

  const realStatSync = fs.statSync;
  vi.spyOn(fs, "statSync").mockImplementation(
    (statPath: fs.PathLike): fs.Stats => {
      const st = realStatSync(statPath);
      if (statPath === big) {
        Object.defineProperty(st, "size", { value: 80 * 1024 * 1024 });
      }
      return st;
    }
  );

  assert.equal(parseChatSessionFile(big, null), null);
  vi.restoreAllMocks();

  assert.notEqual(parseChatSessionFile(big, null), null);
});

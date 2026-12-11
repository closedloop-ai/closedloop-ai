import {
  appendFileSync,
  mkdirSync,
  rmdirSync,
  truncateSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createTranscriptCache } from "../src/main/database/transcript.js";
import { createTempDirManager } from "./helpers/temp-dir.js";

const { makeTempDir } = createTempDirManager("transcript-cov-");

const MODEL = "claude-3-5-sonnet-20241022";
const FIXED_MTIME = new Date("2025-06-01T00:00:00.000Z");
const OVER_LARGE_FILE_SIZE_BYTES = 200 * 1024 * 1024 + 1;

function usageLine(overrides: {
  uuid: string;
  inputTokens: number;
  timestamp: string;
}) {
  return {
    uuid: overrides.uuid,
    message: {
      model: MODEL,
      usage: {
        input_tokens: overrides.inputTokens,
        output_tokens: 50,
        cache_read_input_tokens: 20,
        cache_creation_input_tokens: 5,
      },
      id: `msg_${overrides.uuid}`,
    },
    requestId: `req_${overrides.uuid}`,
    timestamp: overrides.timestamp,
  };
}

describe("processLinesIntoMap: compaction summary counter", () => {
  it("increments compactionCount for an isCompactSummary line", () => {
    const dir = makeTempDir();
    const fp = path.join(dir, "session.jsonl");
    writeFileSync(
      fp,
      `${JSON.stringify({ isCompactSummary: true })}\n${JSON.stringify(
        usageLine({
          uuid: "00000000-0000-4000-8000-000000000001",
          inputTokens: 10,
          timestamp: "2025-06-01T00:00:00Z",
        })
      )}\n`,
      "utf8"
    );
    const cache = createTranscriptCache();
    const result = cache(fp);
    expect(result?.compactionCount).toBe(1);
  });
});

describe("processLinesIntoMap: API-error timestamp tracking", () => {
  it("tracks message.type==='error' (no isApiErrorMessage flag) and keeps the LATER of two error timestamps", () => {
    const dir = makeTempDir();
    const fp = path.join(dir, "session.jsonl");
    const line1 = {
      timestamp: "2025-06-01T00:00:05Z",
      message: { type: "error", error: "server overloaded" },
    };
    const line2 = usageLine({
      uuid: "00000000-0000-4000-8000-000000000002",
      inputTokens: 10,
      timestamp: "2025-06-01T00:00:08Z",
    });
    const line3 = {
      timestamp: "2025-06-01T00:00:10Z",
      isApiErrorMessage: true,
    };
    writeFileSync(
      fp,
      `${JSON.stringify(line1)}\n${JSON.stringify(line2)}\n${JSON.stringify(line3)}\n`,
      "utf8"
    );
    const cache = createTranscriptCache();
    const result = cache(fp);
    expect(result?.hasTrailingApiError).toBe(true);
  });
});

describe("createTranscriptCache: oversized-file eviction", () => {
  it("evicts a previously-cached entry once the file grows past the size cap", () => {
    const dir = makeTempDir();
    const fp = path.join(dir, "session.jsonl");
    const original = usageLine({
      uuid: "00000000-0000-4000-8000-000000000010",
      inputTokens: 100,
      timestamp: "2025-06-01T00:00:00Z",
    });
    writeFileSync(fp, `${JSON.stringify(original)}\n`, "utf8");
    utimesSync(fp, FIXED_MTIME, FIXED_MTIME);
    const cache = createTranscriptCache();
    const cached = cache(fp);
    expect(cached?.tokensByModel.get(original.message.model)?.input).toBe(100);

    truncateSync(fp, OVER_LARGE_FILE_SIZE_BYTES);
    expect(cache(fp)).toBeNull();

    const replacement = usageLine({
      uuid: "00000000-0000-4000-8000-000000000010",
      inputTokens: 999,
      timestamp: "2025-06-01T00:00:00Z",
    });
    expect(JSON.stringify(replacement).length).toBe(
      JSON.stringify(original).length
    );
    writeFileSync(fp, `${JSON.stringify(replacement)}\n`, "utf8");
    utimesSync(fp, FIXED_MTIME, FIXED_MTIME);

    const afterEviction = cache(fp);
    expect(
      afterEviction?.tokensByModel.get(original.message.model)?.input
    ).toBe(999);
  });

  it("skips the (no-op) delete when a file is oversized on its very first read", () => {
    const dir = makeTempDir();
    const fp = path.join(dir, "session.jsonl");
    writeFileSync(fp, "", "utf8");
    truncateSync(fp, OVER_LARGE_FILE_SIZE_BYTES);
    const cache = createTranscriptCache();
    expect(cache(fp)).toBeNull();
  });
});

describe("createTranscriptCache: incremental growth read", () => {
  it("reads only the newly-appended, newline-terminated bytes when the file grows at the same mtime", () => {
    const dir = makeTempDir();
    const fp = path.join(dir, "session.jsonl");
    writeFileSync(
      fp,
      `${JSON.stringify(
        usageLine({
          uuid: "00000000-0000-4000-8000-000000000020",
          inputTokens: 100,
          timestamp: "2025-06-01T00:00:00Z",
        })
      )}\n`,
      "utf8"
    );
    utimesSync(fp, FIXED_MTIME, FIXED_MTIME);
    const cache = createTranscriptCache();
    const first = cache(fp);
    expect(first?.tokensByModel.size).toBe(1);

    const appended = usageLine({
      uuid: "00000000-0000-4000-8000-000000000021",
      inputTokens: 200,
      timestamp: "2025-06-01T00:00:01Z",
    });
    appendFileSync(fp, `${JSON.stringify(appended)}\n`, "utf8");
    utimesSync(fp, FIXED_MTIME, FIXED_MTIME);

    const second = cache(fp);
    expect(second?.tokensByModel.get(appended.message.model)?.input).toBe(300);
  });

  it("leaves the dedup map unchanged when the newly-grown bytes have no trailing newline yet", () => {
    const dir = makeTempDir();
    const fp = path.join(dir, "session.jsonl");
    writeFileSync(
      fp,
      `${JSON.stringify(
        usageLine({
          uuid: "00000000-0000-4000-8000-000000000030",
          inputTokens: 100,
          timestamp: "2025-06-01T00:00:00Z",
        })
      )}\n`,
      "utf8"
    );
    utimesSync(fp, FIXED_MTIME, FIXED_MTIME);
    const cache = createTranscriptCache();
    const first = cache(fp);
    expect(first?.tokensByModel.size).toBe(1);

    appendFileSync(
      fp,
      JSON.stringify(
        usageLine({
          uuid: "00000000-0000-4000-8000-000000000031",
          inputTokens: 200,
          timestamp: "2025-06-01T00:00:01Z",
        })
      ),
      "utf8"
    );
    utimesSync(fp, FIXED_MTIME, FIXED_MTIME);

    const second = cache(fp);
    expect(second?.tokensByModel.size).toBe(1);
    expect(second?.tokensByModel.get(MODEL)?.input).toBe(100);
  });
});

describe("createTranscriptCache: unreadable-path catch", () => {
  it("evicts a previously-cached entry when the path becomes unreadable (a directory replaces the file)", () => {
    const dir = makeTempDir();
    const fp = path.join(dir, "session.jsonl");
    writeFileSync(
      fp,
      `${JSON.stringify(
        usageLine({
          uuid: "00000000-0000-4000-8000-000000000040",
          inputTokens: 100,
          timestamp: "2025-06-01T00:00:00Z",
        })
      )}\n`,
      "utf8"
    );
    utimesSync(fp, FIXED_MTIME, FIXED_MTIME);
    const cache = createTranscriptCache();
    expect(cache(fp)?.tokensByModel.size).toBe(1);

    unlinkSync(fp);
    mkdirSync(fp);

    expect(cache(fp)).toBeNull();

    const replacement = usageLine({
      uuid: "00000000-0000-4000-8000-000000000040",
      inputTokens: 999,
      timestamp: "2025-06-01T00:00:00Z",
    });
    rmdirSync(fp);
    writeFileSync(fp, `${JSON.stringify(replacement)}\n`, "utf8");
    utimesSync(fp, FIXED_MTIME, FIXED_MTIME);

    const afterEviction = cache(fp);
    expect(afterEviction?.tokensByModel.get(MODEL)?.input).toBe(999);
  });

  it("stays a no-op when a never-cached path is unreadable from the start", () => {
    const dir = makeTempDir();
    const fp = path.join(dir, "was-never-cached");
    mkdirSync(fp);
    const cache = createTranscriptCache();
    expect(cache(fp)).toBeNull();
  });
});

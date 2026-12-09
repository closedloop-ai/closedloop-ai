import assert from "node:assert/strict";
import { test } from "vitest";
import {
  SQLITE_DEFAULT_PAGE_SIZE_BYTES,
  WAL_FILE_HEADER_BYTES,
  WAL_FRAME_HEADER_BYTES,
} from "../src/main/database/connection-pragmas.js";
import {
  isMissingFileError,
  readPragmaNumber,
  walFramesFromFileBytes,
  walSidecarPath,
} from "../src/main/database/prisma-client.js";

const FRAME_BYTES = WAL_FRAME_HEADER_BYTES + SQLITE_DEFAULT_PAGE_SIZE_BYTES;

test("walSidecarPath appends the -wal suffix to a file: config URL", () => {
  assert.equal(
    walSidecarPath("file:/store/agent-dashboard.sqlite"),
    "/store/agent-dashboard.sqlite-wal"
  );
});

test("walSidecarPath strips a libSQL query string before suffixing", () => {
  assert.equal(
    walSidecarPath("file:/store/agent-dashboard.sqlite?mode=rwc"),
    "/store/agent-dashboard.sqlite-wal"
  );
});

test("walSidecarPath returns null when there is no local file to measure", () => {
  assert.equal(walSidecarPath("file::memory:"), null);
  assert.equal(walSidecarPath("file:"), null);
  assert.equal(walSidecarPath("libsql://example.turso.io"), null);
  assert.equal(walSidecarPath("https://example.turso.io"), null);
});

test("walFramesFromFileBytes converts a sidecar size to a frame count", () => {
  assert.equal(
    walFramesFromFileBytes(
      WAL_FILE_HEADER_BYTES + FRAME_BYTES * 3,
      SQLITE_DEFAULT_PAGE_SIZE_BYTES
    ),
    3
  );
});

test("walFramesFromFileBytes honours a non-default page size", () => {
  const pageSize = 8192;
  const frameBytes = WAL_FRAME_HEADER_BYTES + pageSize;
  assert.equal(
    walFramesFromFileBytes(WAL_FILE_HEADER_BYTES + frameBytes * 5, pageSize),
    5
  );
});

test("walFramesFromFileBytes reports a genuine 0 for an empty WAL", () => {
  assert.equal(
    walFramesFromFileBytes(
      WAL_FILE_HEADER_BYTES,
      SQLITE_DEFAULT_PAGE_SIZE_BYTES
    ),
    0
  );
  assert.equal(walFramesFromFileBytes(0, SQLITE_DEFAULT_PAGE_SIZE_BYTES), 0);
});

test("walFramesFromFileBytes floors a partially-written trailing frame", () => {
  assert.equal(
    walFramesFromFileBytes(
      WAL_FILE_HEADER_BYTES + FRAME_BYTES * 2 + 17,
      SQLITE_DEFAULT_PAGE_SIZE_BYTES
    ),
    2
  );
});

test("walFramesFromFileBytes returns null (not 0) for a nonsensical input", () => {
  assert.equal(
    walFramesFromFileBytes(Number.NaN, SQLITE_DEFAULT_PAGE_SIZE_BYTES),
    null
  );
  assert.equal(
    walFramesFromFileBytes(-1, SQLITE_DEFAULT_PAGE_SIZE_BYTES),
    null
  );
  assert.equal(walFramesFromFileBytes(1024, 0), null);
  assert.equal(walFramesFromFileBytes(1024, -4096), null);
  assert.equal(walFramesFromFileBytes(1024, Number.NaN), null);
});

test("readPragmaNumber reads the value from an array row", () => {
  assert.equal(readPragmaNumber([[4096]], "page_size"), 4096);
});

test("readPragmaNumber reads the value from an object row", () => {
  assert.equal(readPragmaNumber([{ page_size: 8192 }], "page_size"), 8192);
});

test("readPragmaNumber returns null for a missing, renamed, or bad row", () => {
  assert.equal(readPragmaNumber([], "page_size"), null);
  assert.equal(readPragmaNumber([null], "page_size"), null);
  assert.equal(readPragmaNumber([undefined], "page_size"), null);
  assert.equal(readPragmaNumber([{ pageSize: 4096 }], "page_size"), null);
  assert.equal(readPragmaNumber([["not-a-number"]], "page_size"), null);
  assert.equal(readPragmaNumber([[-1]], "page_size"), null);
});

test("isMissingFileError separates an absent sidecar from a real stat failure", () => {
  assert.equal(
    isMissingFileError(Object.assign(new Error("x"), { code: "ENOENT" })),
    true
  );
  assert.equal(
    isMissingFileError(Object.assign(new Error("x"), { code: "EACCES" })),
    false
  );
  assert.equal(
    isMissingFileError(Object.assign(new Error("x"), { code: "EIO" })),
    false
  );
  assert.equal(isMissingFileError(new Error("no code")), false);
  assert.equal(isMissingFileError(null), false);
  assert.equal(isMissingFileError("ENOENT"), false);
});

import { describe, expect, it } from "vitest";
import {
  TRACE_COMMENT_CREATE_MARKER_TTL_MS,
  TRACE_COMMENT_DELETE_TOMBSTONE_TTL_MS,
} from "../trace-comments-merge";
import { TRACE_COMMENTS_READ_TIMEOUT_MS } from "../trace-comments-poll-cadence";

describe("TRACE_COMMENTS_READ_TIMEOUT_MS (ISS-5110)", () => {
  it("expires a read before its own create marker and delete tombstone do", () => {
    expect(TRACE_COMMENTS_READ_TIMEOUT_MS).toBeLessThan(
      TRACE_COMMENT_DELETE_TOMBSTONE_TTL_MS
    );
    expect(TRACE_COMMENTS_READ_TIMEOUT_MS).toBeLessThan(
      TRACE_COMMENT_CREATE_MARKER_TTL_MS
    );
  });
});

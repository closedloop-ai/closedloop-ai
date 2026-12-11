import { describe, expect, it } from "vitest";
import { parseClaudeTranscript } from "./parse-claude";

const USER_LINE = JSON.stringify({
  type: "user",
  timestamp: "2026-07-09T12:00:00.000Z",
  cwd: "/workspace/project",
  message: { role: "user", content: "go" },
});

const systemLine = (payload: Record<string, unknown>) =>
  JSON.stringify({
    type: "system",
    timestamp: "2026-07-09T12:00:01.000Z",
    ...payload,
  });

describe("only a turn_duration system record becomes a turn duration", () => {
  it("records the measured duration of a turn_duration record", async () => {
    const session = await parseClaudeTranscript(
      [USER_LINE, systemLine({ subtype: "turn_duration", durationMs: 1234 })],
      { sessionId: "system-record" }
    );
    expect(session?.turnDurations).toEqual([
      { durationMs: 1234, timestamp: "2026-07-09T12:00:01.000Z" },
    ]);
  });

  it("ignores a timed system record of another subtype", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        systemLine({ subtype: "compact_boundary", durationMs: 5678 }),
      ],
      { sessionId: "system-record" }
    );
    expect(session?.turnDurations).toEqual([]);
  });

  it("ignores a turn_duration record whose duration is not a number", async () => {
    const session = await parseClaudeTranscript(
      [USER_LINE, systemLine({ subtype: "turn_duration", durationMs: "1234" })],
      { sessionId: "system-record" }
    );
    expect(session?.turnDurations).toEqual([]);
  });

  it("ignores a turn_duration record carrying no duration at all", async () => {
    const session = await parseClaudeTranscript(
      [USER_LINE, systemLine({ subtype: "turn_duration" })],
      { sessionId: "system-record" }
    );
    expect(session?.turnDurations).toEqual([]);
  });
});

describe("a turn duration is admitted only when it is non-negative", () => {
  it("drops a negative turn duration", async () => {
    const session = await parseClaudeTranscript(
      [USER_LINE, systemLine({ subtype: "turn_duration", durationMs: -5000 })],
      { sessionId: "negative-duration" }
    );
    expect(session?.turnDurations).toEqual([]);
  });

  it("keeps a zero-length turn", async () => {
    const session = await parseClaudeTranscript(
      [USER_LINE, systemLine({ subtype: "turn_duration", durationMs: 0 })],
      { sessionId: "zero-duration" }
    );
    expect(session?.turnDurations).toEqual([
      { durationMs: 0, timestamp: "2026-07-09T12:00:01.000Z" },
    ]);
  });

  it("keeps a positive turn unchanged beside a dropped negative one", async () => {
    const session = await parseClaudeTranscript(
      [
        USER_LINE,
        systemLine({ subtype: "turn_duration", durationMs: -5000 }),
        systemLine({ subtype: "turn_duration", durationMs: 5000 }),
      ],
      { sessionId: "mixed-duration" }
    );
    expect(session?.turnDurations).toEqual([
      { durationMs: 5000, timestamp: "2026-07-09T12:00:01.000Z" },
    ]);
  });

  it("keeps a fractional millisecond", async () => {
    const session = await parseClaudeTranscript(
      [USER_LINE, systemLine({ subtype: "turn_duration", durationMs: 1.5 })],
      { sessionId: "fractional-duration" }
    );
    expect(session?.turnDurations).toEqual([
      { durationMs: 1.5, timestamp: "2026-07-09T12:00:01.000Z" },
    ]);
  });
});

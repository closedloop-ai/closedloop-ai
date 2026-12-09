import { describe, expect, it } from "vitest";
import { parseClaudeTranscript, scanTranscriptLines } from "./parse-claude";
import { createSessionAccumulator } from "./parse-claude-accumulator";
import { reportUnknownRecords } from "./parse-claude-drift";

const READABLE_LINE = JSON.stringify({
  type: "user",
  timestamp: "2026-07-09T12:00:00.000Z",
  cwd: "/workspace/project",
  message: { role: "user", content: "go" },
});

const unreadableLine = (timestamp: unknown) =>
  JSON.stringify({
    type: "user",
    timestamp,
    cwd: "/workspace/project",
    message: { role: "user", content: "go" },
  });

async function report(lines: string[]): Promise<string[]> {
  const messages: string[] = [];
  const accumulator = createSessionAccumulator({ collectDiagnostics: true });
  await scanTranscriptLines(lines, accumulator);
  reportUnknownRecords(accumulator, (message) => messages.push(message));
  return messages;
}

describe("unreadable Claude timestamps are reported (ISS-6738)", () => {
  it("counts a non-empty unreadable stamp among readable ones", async () => {
    const messages = await report([
      READABLE_LINE,
      unreadableLine("not-a-date"),
      unreadableLine("also-not-a-date"),
    ]);

    const line = messages.find((message) =>
      message.startsWith("Unreadable timestamps:")
    );
    expect(line).toBe("Unreadable timestamps: 2 record(s)");
  });

  it("says so when NO timestamp survived, because the whole import is lost", async () => {
    const messages = await report([unreadableLine("not-a-date")]);

    const line = messages.find((message) =>
      message.startsWith("Unreadable timestamps:")
    );
    expect(line).toContain("1 record(s)");
    expect(line).toContain("NO timestamp survived");
  });

  it("stays silent when every timestamp reads", async () => {
    const messages = await report([READABLE_LINE]);
    expect(
      messages.some((message) => message.startsWith("Unreadable timestamps:"))
    ).toBe(false);
  });

  it("does not count a record that simply carries NO timestamp", async () => {
    const noTimestamp = JSON.stringify({
      type: "user",
      cwd: "/workspace/project",
      message: { role: "user", content: "go" },
    });
    const messages = await report([READABLE_LINE, noTimestamp]);
    expect(
      messages.some((message) => message.startsWith("Unreadable timestamps:"))
    ).toBe(false);
  });

  it("the all-unreadable transcript really does yield no session", async () => {
    const session = await parseClaudeTranscript(
      [unreadableLine("not-a-date")],
      { sessionId: "s-unreadable" }
    );
    expect(session).toBeNull();
  });
});

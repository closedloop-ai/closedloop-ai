import { sessionMeshPresenceValidator } from "@repo/api/src/types/session-mesh";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SessionMeshSessionLabels } from "../src/main/session-mesh/session-mesh-session-label.js";

const fake = vi.hoisted(() => ({
  files: new Map<string, { bytes: Buffer; mtimeMs: number }>(),
  failingIndexReads: 0,
  heldIndexReads: 0,
  holdOpens: false,
  held: [] as (() => void)[],
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const file = (path: unknown) => {
    const found = fake.files.get(String(path));
    if (!found) {
      throw new Error(`ENOENT: ${String(path)}`);
    }
    return found;
  };
  const hold = () =>
    new Promise<void>((release) => {
      fake.held.push(release);
    });
  return {
    ...(await importOriginal<object>()),
    stat: vi.fn((path: unknown) => {
      const { bytes, mtimeMs } = file(path);
      return Promise.resolve({ size: bytes.length, mtimeMs });
    }),
    readFile: vi.fn(async (path: unknown) => {
      const text = file(path).bytes.toString("utf8");
      if (fake.failingIndexReads > 0) {
        fake.failingIndexReads -= 1;
        throw new Error("EIO: transient read failure");
      }
      if (fake.heldIndexReads > 0) {
        fake.heldIndexReads -= 1;
        await hold();
      }
      return text;
    }),
    open: vi.fn(async (path: unknown) => {
      const { bytes } = file(path);
      if (fake.holdOpens) {
        await hold();
      }
      return {
        read: (
          buffer: Buffer,
          offset: number,
          length: number,
          position: number
        ) =>
          Promise.resolve({
            bytesRead: bytes.copy(buffer, offset, position, position + length),
          }),
        close: () => Promise.resolve(),
      };
    }),
  };
});

const INDEX = "/fake/codex/session_index.jsonl";
const TRANSCRIPT = "/fake/claude/s1.jsonl";

function indexLine(name: string, updatedAt: string): string {
  return `${JSON.stringify({ id: "t1", thread_name: name, updated_at: updatedAt })}\n`;
}
function setFile(path: string, text: string, mtimeMs: number): void {
  fake.files.set(path, { bytes: Buffer.from(text, "utf8"), mtimeMs });
}
function listed(agentId: string, harness: "claude" | "codex") {
  return {
    presence: sessionMeshPresenceValidator.parse({
      agentId,
      harness,
      workspace: { repository: "example.test/org/repo", revision: "sha" },
      lineage: { sessionId: agentId.slice(harness.length + 1) },
    }),
  };
}
function drain(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
function releaseHeld(): void {
  for (const release of fake.held.splice(0)) {
    release();
  }
}

beforeEach(() => {
  fake.files.clear();
  fake.failingIndexReads = 0;
  fake.heldIndexReads = 0;
  fake.holdOpens = false;
  releaseHeld();
});

describe("label reads that fail or overlap (ISS-14377 review)", () => {
  it("reads the Codex index again after a failed read, though the index has not changed since", async () => {
    setFile(INDEX, indexLine("thread title", "2026-11-17T10:00:00Z"), 1);
    fake.failingIndexReads = 1;
    const reader = new SessionMeshSessionLabels({
      codexIndexPath: () => INDEX,
    });
    const session = listed("codex:t1", "codex");
    const sessions = new Map([["codex:t1", session]]);

    await reader.refresh(sessions);
    expect(Object.hasOwn(session.presence, "label")).toBe(false);

    await reader.refresh(sessions);
    expect(session.presence.label).toBe("thread title");
  });

  it("never lets an older Codex index read that finishes last put back a title the user renamed", async () => {
    setFile(INDEX, indexLine("before", "2026-11-17T10:00:00Z"), 1);
    fake.heldIndexReads = 1;
    const reader = new SessionMeshSessionLabels({
      codexIndexPath: () => INDEX,
    });
    const session = listed("codex:t1", "codex");
    const sessions = new Map([["codex:t1", session]]);

    const registering = reader.at(
      {
        harness: "codex",
        hookType: "SessionStart",
        data: { session_id: "t1" },
      },
      "codex:t1",
      "t1"
    );
    await drain();
    setFile(
      INDEX,
      `${indexLine("before", "2026-11-17T10:00:00Z")}${indexLine("after", "2026-11-17T11:00:00Z")}`,
      2
    );
    const refreshing = reader.refresh(sessions);
    await drain();
    releaseHeld();
    await Promise.all([registering, refreshing]);

    await reader.refresh(sessions);
    expect(session.presence.label).toBe("after");
  });

  it("registers a session without waiting for a long transcript read, and the next refresh finds its name", async () => {
    const filler = `${JSON.stringify({ type: "user", message: "x".repeat(4000) })}\n`;
    setFile(
      TRANSCRIPT,
      `${JSON.stringify({ type: "custom-title", customTitle: "named", sessionId: "s1" })}\n${filler.repeat(525)}`,
      1
    );
    fake.holdOpens = true;
    const reader = new SessionMeshSessionLabels({
      codexIndexPath: () => INDEX,
    });
    let registered = false;
    const registering = reader
      .at(
        {
          harness: "claude",
          hookType: "SessionStart",
          data: { session_id: "s1", transcript_path: TRANSCRIPT },
        },
        "claude:s1",
        "s1"
      )
      .then((label) => {
        registered = true;
        return label;
      });
    await drain();

    expect(registered).toBe(true);
    expect(await registering).toBeUndefined();

    fake.holdOpens = false;
    releaseHeld();
    const session = listed("claude:s1", "claude");
    await reader.refresh(new Map([["claude:s1", session]]));
    expect(session.presence.label).toBe("named");
  });
});

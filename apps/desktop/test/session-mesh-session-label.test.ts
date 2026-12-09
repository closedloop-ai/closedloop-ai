import {
  appendFileSync,
  mkdtempSync,
  rmSync,
  statSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { sessionMeshPresenceValidator } from "@repo/api/src/types/session-mesh";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  lastClaudeCustomTitle,
  parseCodexSessionIndex,
  SessionMeshSessionLabels,
} from "../src/main/session-mesh/session-mesh-session-label.js";

let directory: string;
let transcript: string;
let index: string;

beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), "mesh-label-"));
  transcript = path.join(directory, "s1.jsonl");
  index = path.join(directory, "session_index.jsonl");
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function title(customTitle: unknown): string {
  return `${JSON.stringify({ type: "custom-title", customTitle, sessionId: "s1" })}\n`;
}
const USER_LINE = `${JSON.stringify({ type: "user", message: "hello" })}\n`;

function claudeEvent(data: Record<string, unknown> = {}) {
  return {
    harness: "claude" as const,
    hookType: "SessionStart",
    data: { session_id: "s1", transcript_path: transcript, ...data },
  };
}
function codexEvent(sessionId: string) {
  return {
    harness: "codex" as const,
    hookType: "SessionStart",
    data: { session_id: sessionId },
  };
}
function labels() {
  return new SessionMeshSessionLabels({ codexIndexPath: () => index });
}
function indexLine(id: string, name: unknown, updatedAt: string): string {
  return `${JSON.stringify({ id, thread_name: name, updated_at: updatedAt })}\n`;
}
async function readWhole(): Promise<string | undefined> {
  const reader = labels();
  await reader.at(claudeEvent(), "claude:s1", "s1");
  const session = listed("claude:s1", "claude");
  await reader.refresh(new Map([["claude:s1", session]]));
  return session.presence.label;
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

describe("AC-1 Claude Code session name (ISS-14377)", () => {
  it("reads the last custom-title record of the transcript the hook names, and never an ai-title", async () => {
    writeFileSync(
      transcript,
      [
        USER_LINE,
        title("first name"),
        `${JSON.stringify({ type: "ai-title", aiTitle: "Generated title" })}\n`,
        title("fleet-orchestrator"),
      ].join("")
    );

    expect(await labels().at(claudeEvent(), "claude:s1", "s1")).toBe(
      "fleet-orchestrator"
    );
  });

  it("gives no name for a transcript with an ai-title and no custom-title record", async () => {
    writeFileSync(
      transcript,
      `${USER_LINE}${JSON.stringify({ type: "ai-title", aiTitle: "Generated title" })}\n`
    );

    expect(await labels().at(claudeEvent(), "claude:s1", "s1")).toBeUndefined();
  });

  it("gives no name when the transcript is missing, and when the hook names none", async () => {
    const reader = labels();

    expect(await reader.at(claudeEvent(), "claude:s1", "s1")).toBeUndefined();
    expect(
      await reader.at(
        claudeEvent({ transcript_path: undefined }),
        "claude:s1",
        "s1"
      )
    ).toBeUndefined();
  });

  it.each([
    ["a customTitle that is not a string", title(42)],
    ["a record with no customTitle", title(undefined)],
    ["a blank customTitle", title("   ")],
    ["a customTitle holding a control character", title("fleet\u0007")],
    ["a customTitle holding a bidi override", title("fleet\u202eorchestrator")],
    ["a customTitle holding a bidi embedding", title("\u202afleet")],
    ["a customTitle holding a bidi isolate", title("\u2066fleet\u2069")],
    ["a customTitle holding a line separator", title("fleet\u2028x")],
    ["a customTitle holding a paragraph separator", title("fleet\u2029x")],
    ["a customTitle over the length bound", title("a".repeat(201))],
    ["a line that is not JSON", '{"type":"custom-title","customTitle":"x\n'],
  ])(
    "gives no name for a transcript whose only title record is %s",
    async (_name, record) => {
      writeFileSync(transcript, `${USER_LINE}${record}`);

      expect(
        await labels().at(claudeEvent(), "claude:s1", "s1")
      ).toBeUndefined();
    }
  );

  it("skips a torn line and keeps the name read before it", () => {
    expect(
      lastClaudeCustomTitle(
        `${title("kept")}{"type":"custom-title","customTitle":"tor`
      )
    ).toBe("kept");
  });

  it("clears the name when a later record is blank or unusable", () => {
    expect(lastClaudeCustomTitle(`${title("named")}${title("")}`)).toBeNull();
    expect(lastClaudeCustomTitle(`${title("named")}${title(7)}`)).toBeNull();
    expect(lastClaudeCustomTitle(USER_LINE)).toBeUndefined();
  });

  it("gives a subagent no name: its hook names its parent's transcript", async () => {
    writeFileSync(transcript, title("fleet-orchestrator"));

    expect(
      await labels().at(
        claudeEvent({ agent_id: "agent-7" }),
        "claude:agent-7",
        "s1"
      )
    ).toBeUndefined();
  });

  it("picks up a rename appended after the first read, keeps the name while nothing new is appended, and drops it when it is cleared", async () => {
    writeFileSync(transcript, `${USER_LINE}${title("before")}`);
    const reader = labels();
    const session = listed("claude:s1", "claude");
    const sessions = new Map([["claude:s1", session]]);
    session.presence = {
      ...session.presence,
      label: await reader.at(claudeEvent(), "claude:s1", "s1"),
    };
    expect(session.presence.label).toBe("before");

    await reader.refresh(sessions);
    expect(session.presence.label).toBe("before");

    appendFileSync(transcript, `${USER_LINE}${title("after")}`);
    await reader.refresh(sessions);
    expect(session.presence.label).toBe("after");

    appendFileSync(transcript, USER_LINE);
    await reader.refresh(sessions);
    expect(session.presence.label).toBe("after");

    appendFileSync(transcript, title(""));
    await reader.refresh(sessions);
    expect(Object.hasOwn(session.presence, "label")).toBe(false);
  });

  it("keeps the last name when the transcript disappears, and forgets a session that is no longer open", async () => {
    writeFileSync(transcript, title("named"));
    const reader = labels();
    const session = listed("claude:s1", "claude");
    const sessions = new Map([["claude:s1", session]]);
    await reader.at(claudeEvent(), "claude:s1", "s1");

    rmSync(transcript);
    await reader.refresh(sessions);
    expect(session.presence.label).toBe("named");
    expect(reader.transcriptPath("claude:s1")).toBe(transcript);

    await reader.refresh(new Map());
    expect(reader.transcriptPath("claude:s1")).toBe(transcript);
    await reader.refresh(sessions);
    await reader.refresh(new Map());
    expect(reader.transcriptPath("claude:s1")).toBe(transcript);

    await reader.refresh(new Map());
    expect(reader.transcriptPath("claude:s1")).toBeUndefined();
  });
});

describe("AC-1 Codex thread title (ISS-14377)", () => {
  it("reads the thread's newest title, the later line on a tie, and never another thread's", async () => {
    writeFileSync(
      index,
      [
        indexLine("t1", "placeholder", "2026-11-17T10:00:00Z"),
        indexLine("t2", "other thread", "2026-11-17T12:00:00Z"),
        indexLine("t1", "generated title", "2026-11-17T10:00:08Z"),
        indexLine("t1", "ox-13467", "2026-11-17T11:00:00Z"),
        indexLine("t1", "ox-13467 renamed", "2026-11-17T11:00:00Z"),
        indexLine("t1", "stale", "2026-11-17T09:00:00Z"),
      ].join("")
    );
    const reader = labels();

    expect(await reader.at(codexEvent("t1"), "codex:t1", "t1")).toBe(
      "ox-13467 renamed"
    );
    expect(await reader.at(codexEvent("t2"), "codex:t2", "t2")).toBe(
      "other thread"
    );
    expect(await reader.at(codexEvent("t3"), "codex:t3", "t3")).toBeUndefined();
  });

  it("gives no name when the index file is missing", async () => {
    expect(
      await labels().at(codexEvent("t1"), "codex:t1", "t1")
    ).toBeUndefined();
  });

  it("skips malformed lines without losing the readable ones", () => {
    const names = parseCodexSessionIndex(
      [
        "not json at all",
        '{"id":"t1","thread_name":"torn',
        JSON.stringify({
          id: "t1",
          thread_name: 42,
          updated_at: "2026-11-17T10:00:00Z",
        }),
        JSON.stringify({ id: "t1", updated_at: "2026-11-17T10:00:00Z" }),
        JSON.stringify({
          id: "t1",
          thread_name: "no date",
          updated_at: "never",
        }),
        JSON.stringify({
          id: "",
          thread_name: "no id",
          updated_at: "2026-11-17T10:00:00Z",
        }),
        JSON.stringify({
          id: "t1",
          thread_name: "bell\u0007",
          updated_at: "2026-11-17T10:00:00Z",
        }),
        JSON.stringify({
          id: "t2",
          thread_name: "  readable  ",
          updated_at: "2026-11-17T10:00:00Z",
        }),
      ].join("\n")
    );

    expect([...names]).toEqual([["t2", "readable"]]);
  });

  it("gives no name from an index holding only malformed lines", async () => {
    writeFileSync(index, 'not json\n{"id":"t1","thread_name":7}\n');

    expect(
      await labels().at(codexEvent("t1"), "codex:t1", "t1")
    ).toBeUndefined();
  });

  it("puts a rename on the open session's presence at the next refresh, and removes the name when the index goes away", async () => {
    writeFileSync(index, indexLine("t1", "before", "2026-11-17T10:00:00Z"));
    const reader = labels();
    const session = listed("codex:t1", "codex");
    const sessions = new Map([["codex:t1", session]]);

    await reader.refresh(sessions);
    expect(session.presence.label).toBe("before");

    appendFileSync(index, indexLine("t1", "after", "2026-11-17T11:00:00Z"));
    utimesSync(index, new Date(), new Date(Date.now() + 5000));
    await reader.refresh(sessions);
    expect(session.presence.label).toBe("after");

    rmSync(index);
    await reader.refresh(sessions);
    expect(Object.hasOwn(session.presence, "label")).toBe(false);
  });
});

describe("AC-1 reader bounds and failure paths (ISS-14377 review fixes)", () => {
  const FILLER = `${JSON.stringify({ type: "user", message: "x".repeat(4000) })}\n`;

  it("finds a name set earlier than the last megabyte of a transcript first seen long after the rename", async () => {
    writeFileSync(
      transcript,
      `${title("named long ago")}${FILLER.repeat(700)}${USER_LINE}`
    );

    expect(await readWhole()).toBe("named long ago");
  });

  it("finds the latest of two names when both sit before the last megabyte, and none in a long transcript that never had one", async () => {
    writeFileSync(
      transcript,
      `${title("first")}${FILLER.repeat(300)}${title("second")}${FILLER.repeat(600)}`
    );
    expect(await readWhole()).toBe("second");

    writeFileSync(transcript, FILLER.repeat(700));
    expect(await readWhole()).toBeUndefined();
  });

  it("picks up a rename appended after a long transcript was first read", async () => {
    writeFileSync(transcript, `${title("before")}${FILLER.repeat(700)}`);
    const reader = labels();
    const session = listed("claude:s1", "claude");
    const sessions = new Map([["claude:s1", session]]);
    await reader.at(claudeEvent(), "claude:s1", "s1");

    appendFileSync(transcript, title("after"));
    await reader.refresh(sessions);

    expect(session.presence.label).toBe("after");
  });

  it("gives a Codex thread no name when its newest title is unusable, never an older one", () => {
    const names = parseCodexSessionIndex(
      [
        indexLine("t1", "older usable title", "2026-11-17T10:00:00Z"),
        indexLine("t1", "newer\u202etitle", "2026-11-17T11:00:00Z"),
        indexLine("t2", "kept", "2026-11-17T10:00:00Z"),
        indexLine("t2", 42, "2026-11-17T09:00:00Z"),
        indexLine("t3", "usable", "2026-11-17T10:00:00Z"),
        indexLine("t3", "   ", "2026-11-17T12:00:00Z"),
        indexLine("t4", "line\u2028separator", "2026-11-17T10:00:00Z"),
        indexLine("t5", "\u2066isolate\u2069", "2026-11-17T10:00:00Z"),
        indexLine("t6", "para\u2029graph", "2026-11-17T10:00:00Z"),
        indexLine("t7", "bell\u0007", "2026-11-17T10:00:00Z"),
      ].join("")
    );

    expect([...names]).toEqual([["t2", "kept"]]);
  });

  it("touches no Codex index while no session is open or only Claude sessions are, and reads it once a Codex session is open", async () => {
    writeFileSync(
      index,
      indexLine("t1", "thread title", "2026-11-17T10:00:00Z")
    );
    writeFileSync(transcript, title("named"));
    let indexLookups = 0;
    const reader = new SessionMeshSessionLabels({
      codexIndexPath: () => {
        indexLookups += 1;
        return index;
      },
    });

    await reader.refresh(new Map());
    await reader.at(claudeEvent(), "claude:s1", "s1");
    await reader.refresh(
      new Map([["claude:s1", listed("claude:s1", "claude")]])
    );
    expect(indexLookups).toBe(0);

    const codex = listed("codex:t1", "codex");
    await reader.refresh(
      new Map([
        ["codex:t1", codex],
        ["codex:t2", listed("codex:t2", "codex")],
      ])
    );
    expect(indexLookups).toBe(1);
    expect(codex.presence.label).toBe("thread title");
  });
});

describe("AC-1 reader concurrency and chunk edges (ISS-14377 round 2)", () => {
  const MEBIBYTE = 1024 * 1024;
  const line = (bytes: number) => `${"x".repeat(bytes - 1)}\n`;

  it("reads a rename appended after two overlapping reads of one growing transcript", async () => {
    writeFileSync(transcript, title("before"));
    const reader = labels();
    const session = listed("claude:s1", "claude");
    const sessions = new Map([["claude:s1", session]]);
    await reader.at(claudeEvent(), "claude:s1", "s1");

    appendFileSync(transcript, line(10_000));
    await Promise.all([
      reader.at(claudeEvent(), "claude:s1", "s1"),
      reader.refresh(sessions),
    ]);
    appendFileSync(transcript, `${title("after")}${line(12_000)}`);
    await reader.refresh(sessions);

    expect(session.presence.label).toBe("after");
  });

  it("finds a title record that a chunk edge cuts in two, wherever the cut falls in it", async () => {
    const record = title("split across the edge");
    const recordBytes = Buffer.byteLength(record);
    for (const cut of [1, Math.floor(recordBytes / 2), recordBytes - 1]) {
      writeFileSync(
        transcript,
        `${USER_LINE}${record}${line(MEBIBYTE - (recordBytes - cut))}`
      );

      expect(await readWhole()).toBe("split across the edge");
    }
  });

  it("finds a title whose multi-byte character a chunk edge cuts in two", async () => {
    const record = title("caf\u00e9 r\u00e9sum\u00e9");
    const before = Buffer.byteLength(record.slice(0, record.indexOf("\u00e9")));
    writeFileSync(
      transcript,
      `${record}${line(MEBIBYTE - (Buffer.byteLength(record) - before - 1))}`
    );

    expect(await readWhole()).toBe("caf\u00e9 r\u00e9sum\u00e9");
  });

  it("reads a rename inside an append larger than one read takes, instead of keeping the old name", async () => {
    writeFileSync(transcript, title("before"));
    const reader = labels();
    const session = listed("claude:s1", "claude");
    const sessions = new Map([["claude:s1", session]]);
    session.presence = {
      ...session.presence,
      label: await reader.at(claudeEvent(), "claude:s1", "s1"),
    };
    expect(session.presence.label).toBe("before");

    appendFileSync(transcript, title("after"));
    truncateSync(
      transcript,
      Buffer.byteLength(title("before")) +
        Buffer.byteLength(title("after")) +
        9 * MEBIBYTE
    );
    appendFileSync(transcript, `\n${USER_LINE}`);
    await reader.refresh(sessions);

    expect(session.presence.label).toBe("after");
  });

  it("gives a Codex subagent's entry no name on refresh while its parent, listed beside it, gets the thread title", async () => {
    writeFileSync(
      index,
      indexLine("t1", "thread title", "2026-11-17T10:00:00Z")
    );
    const parent = listed("codex:t1", "codex");
    const subagent = {
      presence: sessionMeshPresenceValidator.parse({
        agentId: "codex:agent-9",
        harness: "codex",
        workspace: { repository: "example.test/org/repo", revision: "sha" },
        lineage: { sessionId: "t1" },
      }),
    };

    await labels().refresh(
      new Map([
        ["codex:agent-9", subagent],
        ["codex:t1", parent],
      ])
    );

    expect(parent.presence.label).toBe("thread title");
    expect(Object.hasOwn(subagent.presence, "label")).toBe(false);
  });

  it("keeps a name after a long append that holds no rename, whether the name lies beyond the scan bound or the append itself does", async () => {
    const named = title("still current");
    writeFileSync(transcript, named);
    truncateSync(transcript, Buffer.byteLength(named) + 62 * MEBIBYTE);
    appendFileSync(transcript, `\n${USER_LINE}`);
    const grow = (megabytes: number) => {
      truncateSync(
        transcript,
        statSync(transcript).size + megabytes * MEBIBYTE
      );
      appendFileSync(transcript, `\n${USER_LINE}`);
    };
    const reader = labels();
    const session = listed("claude:s1", "claude");
    const sessions = new Map([["claude:s1", session]]);
    await reader.at(claudeEvent(), "claude:s1", "s1");
    await reader.refresh(sessions);
    expect(session.presence.label).toBe("still current");

    grow(9);
    await reader.refresh(sessions);
    expect(session.presence.label).toBe("still current");

    grow(70);
    await reader.refresh(sessions);
    expect(session.presence.label).toBe("still current");
  });

  it("finds a name 62 MiB back from the end and not one 65 MiB back", async () => {
    const record = title("far back");
    const gap = (megabytes: number) => {
      writeFileSync(transcript, record);
      truncateSync(
        transcript,
        Buffer.byteLength(record) + megabytes * MEBIBYTE
      );
      appendFileSync(transcript, `\n${USER_LINE}`);
    };

    gap(62);
    expect(await readWhole()).toBe("far back");

    gap(65);
    expect(await readWhole()).toBeUndefined();
  });
});

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { sessionMeshPresenceValidator } from "@repo/api/src/types/session-mesh";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { publishDesktopMainFeatureFlagAssignmentStore } from "../src/main/auth/desktop-feature-flag-assignment.js";
import type { SessionMeshHookEvent } from "../src/main/session-mesh/session-mesh-hook-contract.js";
import { SessionMeshSessionLabels } from "../src/main/session-mesh/session-mesh-session-label.js";
import {
  isSessionMeshIdleToolEvent,
  sessionMeshToolWork,
} from "../src/main/session-mesh/session-mesh-tool-work.js";
import { enableGrokSessionCollection } from "./grok-session-fixtures.js";
import {
  createMeshHarness,
  disposeMeshHarnesses,
  isPresencePost,
  meshCwd,
  meshDelivery,
  meshEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";

const GROK = SessionMeshHarness.Grok;
const PARENT = "01a1fb1e-d9a9-7db3-ac1e-d78c687b69f5";
const CHILD = "01a1fb1f-014a-7373-bb3c-7a11f2145b42";
const messageId = "5e1f0c2a-0000-4000-8000-000000013912";
const summary = "peer request for the grok session";
const tempDirs: string[] = [];

beforeEach(enableGrokSessionCollection);

afterEach(() => {
  disposeMeshHarnesses();
  publishDesktopMainFeatureFlagAssignmentStore(null);
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function grokEvent(
  hookType: string,
  extra: Record<string, unknown> = {}
): SessionMeshHookEvent {
  return meshEvent(
    hookType,
    { session_id: PARENT, cwd: meshCwd, ...extra },
    GROK
  );
}

function childEvent(hookType: string, extra: Record<string, unknown> = {}) {
  return grokEvent(hookType, {
    session_id: CHILD,
    subagentType: "general-purpose",
    ...extra,
  });
}

function presencesOf(h: ReturnType<typeof createMeshHarness>) {
  return h.requests
    .filter(isPresencePost)
    .map((request) => request.body as Record<string, unknown>);
}

describe("Grok context delivery", () => {
  it("hands over the context on a non-edit tool call", async () => {
    const h = createMeshHarness();
    h.state.inboxFor = (agentId) =>
      agentId === `${GROK}:${PARENT}`
        ? [meshDelivery({ id: messageId, recipientAgentId: agentId, summary })]
        : [];
    const runtime = h.runtime();
    await runtime.handle(grokEvent("SessionStart"));
    await runtime.whenIdle();
    await runtime.handle(grokEvent("UserPromptSubmit", { prompt: "go" }));
    await runtime.whenIdle();
    const read = await runtime.handle(
      grokEvent("PreToolUse", {
        tool_name: "read_file",
        tool_use_id: "call-read",
        tool_input: { path: "README.md" },
      })
    );
    expect(read.additionalContext).toContain(summary);
  });

  it("does no work for a non-edit tool call, and still claims an edit", () => {
    const read = grokEvent("PreToolUse", { tool_name: "read_file" });
    const edit = grokEvent("PreToolUse", { tool_name: "search_replace" });
    expect(isSessionMeshIdleToolEvent(read)).toBe(true);
    expect(isSessionMeshIdleToolEvent(edit)).toBe(false);
  });
});

describe("a Grok session across a Desktop restart", () => {
  it("is restored from a ledger an older build can still read", async () => {
    const h = createMeshHarness();
    const first = h.runtime();
    await first.handle(grokEvent("SessionStart"));
    await first.handle(
      meshEvent("SessionStart", { session_id: "claude-1", cwd: meshCwd })
    );
    await first.whenIdle();
    first.stop();

    const written = h.ledger() as ReturnType<typeof h.ledger> & {
      grokSessions?: Array<{ agentId: string; harness: string }>;
    };
    expect(written.sessions?.map((row) => row.agentId)).toEqual([
      "claude:claude-1",
    ]);
    expect(written.grokSessions?.map((row) => row.agentId)).toEqual([
      `${GROK}:${PARENT}`,
    ]);
    expect(preGrokLedgerReader.safeParse(written).success).toBe(true);

    const requestsBefore = h.requests.length;
    const second = h.runtime();
    second.start();
    await second.whenIdle();
    const restored = h.requests
      .slice(requestsBefore)
      .filter(isPresencePost)
      .map((request) => request.body?.agentId);
    expect(restored).toContain(`${GROK}:${PARENT}`);
    second.stop();
  });

  it("is not restored, nor advertised and withdrawn, while the Grok key is off", async () => {
    const h = createMeshHarness();
    const first = h.runtime();
    await first.handle(grokEvent("SessionStart"));
    await first.whenIdle();
    first.stop();
    publishDesktopMainFeatureFlagAssignmentStore(null);

    const requestsBefore = h.requests.length;
    const second = h.runtime();
    second.start();
    await second.whenIdle();
    const touched = h.requests
      .slice(requestsBefore)
      .filter((request) => request.path === "/session-mesh/presence")
      .map((request) => `${request.method} ${String(request.body?.agentId)}`);
    expect(touched.filter((line) => line.includes(GROK))).toEqual([]);
    second.stop();
  });
});

describe("Grok subagents", () => {
  it("registers a subagent under its parent and ends it with SubagentStop", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await runtime.handle(grokEvent("SessionStart"));
    await runtime.handle(
      grokEvent("SubagentStart", {
        subagentId: CHILD,
        subagentType: "general-purpose",
      })
    );
    await runtime.handle(
      childEvent("PreToolUse", {
        tool_name: "search_replace",
        tool_use_id: "call-child-edit",
        tool_input: { file_path: path.join(meshCwd, "b.ts") },
      })
    );
    await runtime.whenIdle();
    const child = presencesOf(h).find(
      (presence) => presence.agentId === `${GROK}:${CHILD}`
    );
    expect(child?.lineage).toMatchObject({ sessionId: PARENT });
    expect(
      presencesOf(h).some(
        (presence) => presence.agentId === `${GROK}:${PARENT}`
      )
    ).toBe(true);

    const requestsBefore = h.requests.length;
    await runtime.handle(childEvent("SubagentStop"));
    await runtime.handle(childEvent("SessionEnd"));
    await runtime.whenIdle();
    const deleted = h.requests
      .slice(requestsBefore)
      .filter((request) => request.method === "DELETE")
      .map((request) => request.body);
    expect(deleted).toEqual([{ agentId: `${GROK}:${CHILD}` }]);
  });

  it("drops a subagent event whose parent it never saw", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await runtime.handle(childEvent("PreToolUse", { tool_name: "write" }));
    await runtime.whenIdle();
    expect(presencesOf(h)).toEqual([]);
  });
});

describe("a Grok session's name", () => {
  function summaryAt(content: Record<string, unknown>, sessionId = PARENT) {
    const dir = tempDir("mesh-grok-label-");
    const session = path.join(dir, sessionId);
    mkdirSync(session);
    writeFileSync(path.join(session, "summary.json"), JSON.stringify(content));
    return path.join(session, "updates.jsonl");
  }

  it("is the title a /rename set, and none for a generated one", async () => {
    const labels = new SessionMeshSessionLabels();
    const agentId = `${GROK}:${PARENT}`;
    const renamed = summaryAt({
      generated_title: "Mesh probe",
      title_is_manual: true,
    });
    expect(
      await labels.at(
        grokEvent("SessionStart", { transcript_path: renamed }),
        agentId,
        PARENT
      )
    ).toBe("Mesh probe");
    const generated = summaryAt({
      generated_title: "Spawn subagent",
      title_is_manual: false,
    });
    expect(
      await labels.at(
        grokEvent("SessionStart", { transcript_path: generated }),
        agentId,
        PARENT
      )
    ).toBeUndefined();
  });

  it("is a subagent's own /rename title, at registration and on refresh, though its lineage names the parent", async () => {
    const labels = new SessionMeshSessionLabels();
    const agentId = `${GROK}:${CHILD}`;
    const transcript = summaryAt(
      { generated_title: "Child probe", title_is_manual: true },
      CHILD
    );
    const parentTranscript = summaryAt({
      generated_title: "Parent probe",
      title_is_manual: true,
    });
    const start = grokEvent("SubagentStart", {
      agent_id: CHILD,
      transcript_path: parentTranscript,
    });
    expect(await labels.at(start, agentId, PARENT)).toBeUndefined();
    const own = grokEvent("PostToolUse", {
      agent_id: CHILD,
      transcript_path: transcript,
    });
    expect(await labels.at(own, agentId, PARENT)).toBe("Child probe");

    writeFileSync(
      path.join(path.dirname(transcript), "summary.json"),
      JSON.stringify({
        generated_title: "Child renamed",
        title_is_manual: true,
      })
    );
    const session = {
      presence: sessionMeshPresenceValidator.parse({
        agentId,
        harness: GROK,
        workspace: { repository: "example.test/org/repo", revision: "sha" },
        lineage: { sessionId: PARENT },
      }),
    };
    await labels.refresh(new Map([[agentId, session]]));
    expect(session.presence.label).toBe("Child renamed");
  });
});

describe("a Grok session's name, read again", () => {
  it("keeps the name over a summary it cannot parse, and drops it once the summary is gone", async () => {
    const dir = tempDir("mesh-grok-relabel-");
    const summaryFile = path.join(dir, "summary.json");
    const transcript = path.join(dir, "updates.jsonl");
    writeFileSync(
      summaryFile,
      JSON.stringify({ generated_title: "Mesh probe", title_is_manual: true })
    );
    const labels = new SessionMeshSessionLabels();
    const agentId = `${GROK}:${PARENT}`;
    const start = grokEvent("SessionStart", { transcript_path: transcript });
    expect(await labels.at(start, agentId, PARENT)).toBe("Mesh probe");
    writeFileSync(summaryFile, '{"generated_title": "Mesh pr');
    expect(await labels.at(start, agentId, PARENT)).toBe("Mesh probe");
    rmSync(summaryFile);
    expect(await labels.at(start, agentId, PARENT)).toBeUndefined();
  });
});

describe("a Grok ClosedLoop MCP write", () => {
  it("counts as work under Grok's server__tool name", () => {
    const write = grokEvent("PostToolUse", {
      tool_name: "closedloop__update-document",
      tool_input: { documentId: "ISS-13911" },
      tool_response: { content: [{ type: "text", text: "ok" }] },
    });
    expect(isSessionMeshIdleToolEvent(write)).toBe(false);
    expect(sessionMeshToolWork(write, "github.com/org/repo", {})).toEqual([
      { subjects: ["ISS-13911"] },
    ]);
  });
});

const preGrokLedgerReader = z.object({
  version: z.literal(1),
  sessions: z
    .array(
      z.object({
        agentId: z.string().min(1),
        sessionId: z.string().min(1),
        harness: z.enum(["claude", "codex"]),
        sourceKey: z.string(),
        cwd: z.string().min(1),
        touched: z.number().finite(),
      })
    )
    .optional(),
});

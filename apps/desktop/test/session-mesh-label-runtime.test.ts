import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { SessionMeshSessionLabels } from "../src/main/session-mesh/session-mesh-session-label.js";
import {
  createMeshHarness,
  disposeMeshHarnesses,
  isPresencePost,
  meshCwd,
  meshEvent,
  sessionEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";
import { isBatchPost } from "./session-mesh-wake-runtime-harness.js";

afterEach(() => {
  vi.useRealTimers();
  disposeMeshHarnesses();
});

function title(customTitle: string): string {
  return `${JSON.stringify({ type: "custom-title", customTitle, sessionId: "s1" })}\n`;
}

const sentPresence = z.looseObject({
  agentId: z.string(),
  label: z.string().optional(),
});
const sentPresences = z.array(sentPresence).catch([]);
type SentPresence = z.infer<typeof sentPresence>;

function labelHarness(directory?: string) {
  vi.useFakeTimers();
  const h = createMeshHarness(directory);
  const transcript = path.join(h.directory, "s1.jsonl");
  const index = path.join(h.directory, "session_index.jsonl");
  h.state.respond = (request) => {
    return isBatchPost(request)
      ? Response.json({
          success: true,
          data: {
            results: sentPresences
              .parse(request.body?.presences)
              .map((presence) => ({ agentId: presence.agentId, ok: true })),
          },
        })
      : undefined;
  };
  const labels = new SessionMeshSessionLabels({ codexIndexPath: () => index });
  const runtime = h.runtime({ sessionLabels: labels });
  const send = async (event: Parameters<typeof runtime.handle>[0]) => {
    await runtime.handle(event);
    await runtime.whenIdle();
  };
  const settle = async () => {
    await runtime.whenIdle();
    await labels.settled();
  };
  const tick = async () => {
    await vi.advanceTimersByTimeAsync(5000);
    await settle();
  };
  const registered = (): SentPresence[] =>
    h.requests.filter(isPresencePost).flatMap((request) => {
      const sent = sentPresence.safeParse(request.body);
      return sent.success ? [sent.data] : [];
    });
  const lastBeat = (): SentPresence[] =>
    sentPresences.parse(h.requests.filter(isBatchPost).at(-1)?.body?.presences);
  return {
    h,
    runtime,
    send,
    settle,
    tick,
    registered,
    lastBeat,
    transcript,
    index,
  };
}

describe("AC-1 a session's name on its Mesh presence (ISS-14377)", () => {
  it("registration sends the Claude Code session name read from the transcript the hook names", async () => {
    const t = labelHarness();
    writeFileSync(t.transcript, title("fleet-orchestrator"));

    await t.send(
      sessionEvent("SessionStart", "s1", { transcript_path: t.transcript })
    );

    expect(t.registered().at(-1)).toMatchObject({
      agentId: "claude:s1",
      label: "fleet-orchestrator",
    });
  });

  it("registers a session with no name, an unusable name or no transcript with no label key, as before the field existed", async () => {
    const t = labelHarness();
    writeFileSync(t.transcript, title("bell\u0007"));

    await t.send(sessionEvent("SessionStart", "s1"));
    await t.send(
      sessionEvent("UserPromptSubmit", "s1", { transcript_path: t.transcript })
    );
    await t.send(
      sessionEvent("SessionStart", "s2", {
        transcript_path: path.join(t.h.directory, "missing.jsonl"),
      })
    );
    const untitled = path.join(t.h.directory, "s3.jsonl");
    writeFileSync(untitled, `${JSON.stringify({ type: "user" })}\n`);
    await t.send(
      sessionEvent("SessionStart", "s3", { transcript_path: untitled })
    );

    const sent = t.registered();
    expect(sent.map((presence) => presence.agentId)).toEqual([
      "claude:s1",
      "claude:s1",
      "claude:s2",
      "claude:s3",
    ]);
    expect(sent.map((presence) => Object.hasOwn(presence, "label"))).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("gives a subagent no label while its session carries one", async () => {
    const t = labelHarness();
    writeFileSync(t.transcript, title("fleet-orchestrator"));

    await t.send(
      sessionEvent("SessionStart", "s1", { transcript_path: t.transcript })
    );
    await t.send(
      sessionEvent("SubagentStart", "s1", {
        agent_id: "agent-7",
        transcript_path: t.transcript,
      })
    );

    const subagent = t
      .registered()
      .find((presence) => presence.agentId === "claude:agent-7");
    expect(subagent).toBeDefined();
    expect(Object.hasOwn(subagent ?? {}, "label")).toBe(false);
  });

  it("keeps the name on a later hook event that names no transcript", async () => {
    const t = labelHarness();
    writeFileSync(t.transcript, title("fleet-orchestrator"));
    await t.send(
      sessionEvent("SessionStart", "s1", { transcript_path: t.transcript })
    );

    await t.send(sessionEvent("UserPromptSubmit", "s1"));

    expect(t.registered().at(-1)?.label).toBe("fleet-orchestrator");
  });

  it("a rename is sent on the second heartbeat after it, with no hook event in between", async () => {
    const t = labelHarness();
    writeFileSync(t.transcript, title("before"));
    await t.send(
      sessionEvent("SessionStart", "s1", { transcript_path: t.transcript })
    );
    t.runtime.start();
    await t.runtime.whenIdle();
    expect(t.lastBeat()).toMatchObject([
      { agentId: "claude:s1", label: "before" },
    ]);

    await t.tick();
    expect(t.lastBeat()).toMatchObject([
      { agentId: "claude:s1", label: "before" },
    ]);

    appendFileSync(t.transcript, title("after"));
    await t.tick();
    expect(t.lastBeat()).toMatchObject([
      { agentId: "claude:s1", label: "before" },
    ]);
    await t.tick();
    expect(t.lastBeat()).toMatchObject([
      { agentId: "claude:s1", label: "after" },
    ]);

    appendFileSync(t.transcript, title(""));
    await t.tick();
    await t.tick();
    expect(t.lastBeat().map((presence) => presence.agentId)).toEqual([
      "claude:s1",
    ]);
    expect(Object.hasOwn(t.lastBeat()[0] ?? {}, "label")).toBe(false);
  });

  it("sends a Codex session's thread title at registration and its rename on the heartbeat after the one that reads it", async () => {
    const t = labelHarness();
    const line = (name: string, at: string) =>
      `${JSON.stringify({ id: "t1", thread_name: name, updated_at: at })}\n`;
    writeFileSync(t.index, line("generated title", "2026-11-17T10:00:00Z"));

    await t.send(
      meshEvent("SessionStart", { session_id: "t1", cwd: meshCwd }, "codex")
    );
    expect(t.registered().at(-1)).toMatchObject({
      agentId: "codex:t1",
      label: "generated title",
    });

    writeFileSync(
      t.index,
      `${line("generated title", "2026-11-17T10:00:00Z")}${line("ox-13467 with a longer name", "2026-11-17T11:00:00Z")}`
    );
    t.runtime.start();
    await t.settle();
    expect(t.lastBeat()).toMatchObject([
      { agentId: "codex:t1", label: "generated title" },
    ]);
    await t.tick();
    expect(t.lastBeat()).toMatchObject([
      { agentId: "codex:t1", label: "ox-13467 with a longer name" },
    ]);
  });

  it("stops sending a session once it ends", async () => {
    const t = labelHarness();
    writeFileSync(t.transcript, title("fleet-orchestrator"));
    await t.send(
      sessionEvent("SessionStart", "s1", { transcript_path: t.transcript })
    );
    await t.send(sessionEvent("SessionEnd", "s1"));
    const beatsBefore = t.h.count(isBatchPost);

    t.runtime.start();
    await t.runtime.whenIdle();
    await t.tick();

    expect(t.h.count(isBatchPost)).toBe(beatsBefore);
  });

  it("reads the name again after a Desktop restart, from the transcript the ledger kept, before any hook event", async () => {
    const first = labelHarness();
    writeFileSync(first.transcript, title("before restart"));
    await first.send(
      sessionEvent("SessionStart", "s1", {
        transcript_path: first.transcript,
      })
    );
    first.runtime.start();
    await first.runtime.whenIdle();
    expect(first.h.ledger().sessions).toMatchObject([
      { agentId: "claude:s1", transcriptPath: first.transcript },
    ]);
    first.runtime.stop();
    appendFileSync(first.transcript, title("renamed while Desktop was closed"));

    const second = labelHarness(first.h.directory);
    second.runtime.start();
    await second.runtime.whenIdle();

    expect(second.lastBeat()).toMatchObject([
      { agentId: "claude:s1", label: "renamed while Desktop was closed" },
    ]);
  });
});

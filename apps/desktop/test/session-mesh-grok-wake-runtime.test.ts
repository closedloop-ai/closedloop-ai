import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { afterEach, describe, expect, it, vi } from "vitest";
import { publishDesktopMainFeatureFlagAssignmentStore } from "../src/main/auth/desktop-feature-flag-assignment.js";
import { sessionMeshWakeNotice } from "../src/main/session-mesh/session-mesh-wake.js";
import { enableGrokSessionCollection } from "./grok-session-fixtures.js";
import {
  disposeMeshHarnesses,
  meshEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";
import { MESSAGE, wakeHarness } from "./session-mesh-wake-runtime-harness.js";

const GROK = SessionMeshHarness.Grok;
const SESSION = "01a20eb8-ba3f-76d1-bd73-34c23a5c9380";
const AGENT = `${GROK}:${SESSION}`;
const CWD = "/repo";

afterEach(() => {
  vi.useRealTimers();
  disposeMeshHarnesses();
  publishDesktopMainFeatureFlagAssignmentStore(null);
});

function grokHarness(
  state: { listed: boolean },
  wakes: () => Record<string, string[]> = () => ({}),
  directory?: string
) {
  const base = wakeHarness(wakes, directory);
  const checked: { sessionId: string; cwd?: string }[] = [];
  const sent: { threadId: string; cwd: string; notice: string }[] = [];
  const runtime = base.h.runtime({
    grokWake: {
      isLoaded: (sessionId, cwd) => {
        checked.push({ sessionId, cwd });
        return Promise.resolve(state.listed);
      },
      send: (input) => {
        sent.push({
          threadId: input.threadId,
          cwd: input.cwd,
          notice: input.notice,
        });
        return Promise.resolve(input.stillWanted?.() !== false);
      },
    },
  });
  const event = async (
    hookType: string,
    extra: Record<string, unknown> = {}
  ) => {
    await runtime.handle(
      meshEvent(hookType, { session_id: SESSION, cwd: CWD, ...extra }, GROK)
    );
    await runtime.whenIdle();
  };
  const tick = async () => {
    await vi.advanceTimersByTimeAsync(5000);
    await runtime.whenIdle();
  };
  const start = async () => {
    runtime.start();
    await runtime.whenIdle();
  };
  return { ...base, runtime, event, tick, start, checked, sent };
}

describe("ISS-13911 waking an idle Grok session through the runtime", () => {
  it("asks the leader once when a Grok turn ends, with the session's directory, and tells the cloud the session can be woken", async () => {
    await enableGrokSessionCollection();
    const { event, tick, start, lastBatch, checked } = grokHarness({
      listed: true,
    });
    await event("SessionStart");
    await event("Stop");
    await start();

    await tick();
    await tick();

    expect(checked).toEqual([{ sessionId: SESSION, cwd: CWD }]);
    expect(lastBatch()).toEqual([[AGENT, true]]);
  });

  it("does not call a Grok session wakeable when the leader does not list it", async () => {
    await enableGrokSessionCollection();
    const { event, tick, start, lastBatch } = grokHarness({ listed: false });
    await event("SessionStart");
    await event("Stop");
    await start();

    await tick();

    expect(lastBatch()).toEqual([[AGENT, undefined]]);
  });

  it("sends the fixed notice to the session when the heartbeat names a message for it", async () => {
    await enableGrokSessionCollection();
    let waiting: Record<string, string[]> = {};
    const { event, tick, start, sent } = grokHarness(
      { listed: true },
      () => waiting
    );
    await event("SessionStart");
    await event("Stop");
    await start();
    await tick();

    waiting = { [AGENT]: [MESSAGE] };
    await tick();

    expect(sent).toEqual([
      { threadId: SESSION, cwd: CWD, notice: sessionMeshWakeNotice(MESSAGE) },
    ]);
  });

  it("never wakes a Grok subagent: its turn end asks the leader nothing, its parent's does", async () => {
    await enableGrokSessionCollection();
    const { event, checked } = grokHarness({ listed: true });
    await event("SessionStart");
    await event("SubagentStart", {
      subagentId: "01a20eb9-0000-7000-8000-000000000001",
    });
    await event("Stop", {
      session_id: "01a20eb9-0000-7000-8000-000000000001",
      subagentType: "general-purpose",
    });
    const askedForSubagent = [...checked];
    await event("Stop");

    expect(askedForSubagent).toEqual([]);
    expect(checked).toEqual([{ sessionId: SESSION, cwd: CWD }]);
  });

  it("never sends to a Grok session after its SessionEnd", async () => {
    await enableGrokSessionCollection();
    let waiting: Record<string, string[]> = {};
    const { event, tick, start, sent, lastBatch } = grokHarness(
      { listed: true },
      () => waiting
    );
    await event("SessionStart");
    await event("Stop");
    await start();
    await tick();
    const listedBefore = lastBatch();

    await event("SessionEnd");
    waiting = { [AGENT]: [MESSAGE] };
    await tick();

    expect(listedBefore).toEqual([[AGENT, true]]);
    expect(sent).toEqual([]);
  });

  it("asks the leader again after a Desktop restart instead of trusting what it knew", async () => {
    await enableGrokSessionCollection();
    const state = { listed: true };
    const first = grokHarness(state);
    await first.event("SessionStart");
    await first.event("Stop");
    await first.start();
    await first.tick();
    first.runtime.stop();
    state.listed = false;

    const second = grokHarness(state, undefined, first.h.directory);
    await second.start();
    await second.tick();

    expect(second.checked).toEqual([{ sessionId: SESSION, cwd: CWD }]);
    expect(second.lastBatch()).toEqual([[AGENT, undefined]]);
  });

  it("with the Grok key off, asks the leader nothing and wakes nothing", async () => {
    const { event, tick, start, checked, sent } = grokHarness(
      { listed: true },
      () => ({ [AGENT]: [MESSAGE] })
    );
    await event("SessionStart");
    await event("Stop");
    await start();
    await tick();

    expect(checked).toEqual([]);
    expect(sent).toEqual([]);
  });
});

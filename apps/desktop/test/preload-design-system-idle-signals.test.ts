import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopRendererEventChannel } from "../src/shared/desktop-renderer-event-channel.js";
import { RendererLifecycleIpcChannel } from "../src/shared/renderer-lifecycle-ipc-channel.js";
import { SHARED_AGENT_SESSIONS_IPC_CHANNELS } from "../src/shared/shared-agent-sessions-contract.js";

type Listener = (...args: unknown[]) => void;

const ipc = vi.hoisted(() => ({
  listeners: new Map<string, Listener>(),
  sends: [] as string[],
  invokes: [] as Array<{ channel: string; args: unknown[] }>,
  pending: [] as Array<() => void>,
  exposed: null as null | Record<string, unknown>,
}));

vi.mock("electron", () => {
  const ipcRenderer = {
    on: (channel: string, listener: Listener) => {
      ipc.listeners.set(channel, listener);
    },
    send: (channel: string) => {
      ipc.sends.push(channel);
    },
    invoke: (channel: string, ...args: unknown[]) => {
      ipc.invokes.push({ channel, args });
      return new Promise((resolve) => {
        ipc.pending.push(() => resolve({ ok: true }));
      });
    },
  };
  return { ipcRenderer, default: { ipcRenderer } };
});
vi.mock("../src/main/preload-common.js", () => ({
  exposeDesktopApi: (extensions: Record<string, unknown>) => {
    ipc.exposed = extensions;
  },
}));

type SessionsApi = {
  list: () => Promise<unknown>;
  detail: (id: string, options?: { initiator: string }) => Promise<unknown>;
};
type Api = {
  agentSessionsApi: SessionsApi;
  onDbChanged: (
    callback: (payload: { sessionId?: string }) => void
  ) => () => void;
};

function api(): Api {
  if (!ipc.exposed) {
    throw new Error("preload did not expose its api");
  }
  return ipc.exposed as Api;
}

async function loadPreload(): Promise<void> {
  vi.resetModules();
  await import("../src/main/preload-design-system.js");
}

function emit(channel: string, ...args: unknown[]): void {
  const listener = ipc.listeners.get(channel);
  if (!listener) {
    throw new Error(`no listener on ${channel}`);
  }
  listener({}, ...args);
}

async function finishAll(): Promise<void> {
  for (const resolve of ipc.pending.splice(0)) {
    resolve();
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
}

function idleSends(): string[] {
  return ipc.sends.filter(
    (channel) => channel === RendererLifecycleIpcChannel.RendererLiveDbIdle
  );
}

beforeEach(() => {
  ipc.listeners.clear();
  ipc.sends = [];
  ipc.invokes = [];
  ipc.pending = [];
  ipc.exposed = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("live DB idle notice", () => {
  it("is not scheduled while the live DB has not reported ready", async () => {
    const idle = vi.fn();
    vi.stubGlobal("requestIdleCallback", idle);
    await loadPreload();
    const read = api().agentSessionsApi.list();
    await finishAll();
    await read;
    expect(idle).not.toHaveBeenCalled();
    expect(idleSends()).toEqual([]);
  });

  it("uses requestIdleCallback once the last read settles, and sends once", async () => {
    const callbacks: Array<() => void> = [];
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => {
      callbacks.push(cb);
    });
    await loadPreload();
    emit(DesktopRendererEventChannel.DbReady);
    const first = api().agentSessionsApi.list();
    const second = api().agentSessionsApi.list();
    ipc.pending.shift()?.();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(callbacks).toHaveLength(0);
    await finishAll();
    await Promise.all([first, second]);
    expect(callbacks).toHaveLength(1);
    callbacks[0]?.();
    expect(idleSends()).toEqual([
      RendererLifecycleIpcChannel.RendererLiveDbIdle,
    ]);
    const third = api().agentSessionsApi.list();
    await finishAll();
    await third;
    expect(callbacks).toHaveLength(1);
    expect(idleSends()).toHaveLength(1);
  });

  it("reschedules instead of sending when a read started before the idle callback ran", async () => {
    const callbacks: Array<() => void> = [];
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => {
      callbacks.push(cb);
    });
    await loadPreload();
    emit(DesktopRendererEventChannel.DbReady);
    const first = api().agentSessionsApi.list();
    await finishAll();
    await first;
    const inFlight = api().agentSessionsApi.list();
    callbacks.shift()?.();
    expect(idleSends()).toEqual([]);
    expect(callbacks).toHaveLength(0);
    await finishAll();
    await inFlight;
    expect(callbacks).toHaveLength(1);
    callbacks.shift()?.();
    expect(idleSends()).toHaveLength(1);
  });

  it("falls back to two animation frames", async () => {
    const frames: Array<() => void> = [];
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
      frames.push(cb);
    });
    await loadPreload();
    emit(DesktopRendererEventChannel.DbReady);
    const read = api().agentSessionsApi.list();
    await finishAll();
    await read;
    expect(frames).toHaveLength(1);
    frames.shift()?.();
    expect(idleSends()).toEqual([]);
    expect(frames).toHaveLength(1);
    frames.shift()?.();
    expect(idleSends()).toHaveLength(1);
  });

  it("falls back to a microtask with no renderer scheduler", async () => {
    await loadPreload();
    emit(DesktopRendererEventChannel.DbReady);
    const read = api().agentSessionsApi.list();
    await finishAll();
    await read;
    expect(idleSends()).toHaveLength(1);
  });
});

describe("read forwarding", () => {
  it("detail omits an absent options argument and forwards a present one", async () => {
    await loadPreload();
    const bare = api().agentSessionsApi.detail("s1");
    const withOptions = api().agentSessionsApi.detail("s2", {
      initiator: "user",
    });
    await finishAll();
    await Promise.all([bare, withOptions]);
    expect(ipc.invokes).toEqual([
      { channel: SHARED_AGENT_SESSIONS_IPC_CHANNELS.detail, args: ["s1"] },
      {
        channel: SHARED_AGENT_SESSIONS_IPC_CHANNELS.detail,
        args: ["s2", { initiator: "user" }],
      },
    ]);
  });
});

describe("DB change fan-out", () => {
  it("delivers pushes, defaults a missing payload to {}, and stops after unsubscribe", async () => {
    await loadPreload();
    const seen: unknown[] = [];
    const unsubscribe = api().onDbChanged((payload) => {
      seen.push(payload);
    });
    emit(DesktopRendererEventChannel.DbChanged, { sessionId: "a" });
    emit(DesktopRendererEventChannel.DbChanged);
    emit(DesktopRendererEventChannel.DbReady);
    unsubscribe();
    emit(DesktopRendererEventChannel.DbChanged, { sessionId: "b" });
    expect(seen).toEqual([{ sessionId: "a" }, {}, {}]);
  });
});

describe("user input reporter", () => {
  it("listens for the five interaction events, captured and passive", async () => {
    const add = vi.fn();
    vi.stubGlobal("addEventListener", add);
    await loadPreload();
    expect(add.mock.calls.map(([name]) => name)).toEqual([
      "keydown",
      "pointerdown",
      "scroll",
      "touchstart",
      "wheel",
    ]);
    for (const call of add.mock.calls) {
      expect(call[2]).toEqual({ capture: true, passive: true });
    }
  });

  it("reports input at most once per 250ms", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-15T12:00:00.000Z"));
    let report: (() => void) | null = null;
    vi.stubGlobal("addEventListener", (_name: string, listener: () => void) => {
      report = listener;
    });
    await loadPreload();
    const fire = (): void => {
      if (!report) {
        throw new Error("no reporter installed");
      }
      report();
    };
    const inputSends = (): number =>
      ipc.sends.filter(
        (channel) => channel === RendererLifecycleIpcChannel.RendererUserInput
      ).length;
    fire();
    expect(inputSends()).toBe(1);
    vi.advanceTimersByTime(249);
    fire();
    expect(inputSends()).toBe(1);
    vi.advanceTimersByTime(1);
    fire();
    expect(inputSends()).toBe(2);
  });
});

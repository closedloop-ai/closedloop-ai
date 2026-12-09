// @vitest-environment jsdom

import { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import {
  HELD_TOKEN_EXPIRY_MARGIN_MS,
  REFRESH_AT_FRACTION,
} from "@repo/realtime-contract/held-token";
import type { IssuedRealtimeToken } from "@repo/realtime-contract/protocol";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type DocSyncConfig,
  DocSyncConfigContext,
} from "../client/doc-sync-config";
import {
  DocSyncRoom,
  type DocSyncRoomState,
  useDocSyncRoom,
} from "../client/doc-sync-room";
import { providers, WebSocketStatus } from "./support/fake-hocuspocus-provider";

vi.mock(
  "@hocuspocus/provider",
  () => import("./support/fake-hocuspocus-provider")
);

const ROOM_ID = "org-1:artifact:PRD-1";
const URL = "ws://doc-sync.example";
const START = 1_000_000_000;
const TOKEN_TTL_MS = 600_000;
const RENEW_AFTER_MS = TOKEN_TTL_MS * REFRESH_AT_FRACTION;

beforeEach(() => {
  providers.length = 0;
  vi.useFakeTimers();
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("DocSyncRoom held token on reconnect (ISS-13325)", () => {
  it("presents the held token on a reconnect while it is unexpired, minting nothing", async () => {
    const { view, provider, fetchToken } = await mountRoom();

    await reconnect(provider);
    await reconnect(provider);

    expect(provider.sent).toEqual(["token-1", "token-1"]);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it("sends nothing and mints no more when a reconnect's mint answers junk after unmount", async () => {
    let answer: (body: unknown) => void = () => undefined;
    const { view, provider, fetchToken } = await mountRoom(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    await reconnect(provider);
    vi.setSystemTime(Date.now() + TOKEN_TTL_MS - HELD_TOKEN_EXPIRY_MARGIN_MS);

    let pending: Promise<void> = Promise.resolve();
    await act(async () => {
      pending = provider.reconnect();
      await Promise.resolve();
    });
    view.unmount();
    answer({ token: "" });
    await act(async () => {
      await pending;
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(provider.sent).toEqual(["token-1"]);
    expect(fetchToken).toHaveBeenCalledTimes(2);
  });

  it("mints exactly once for a reconnect after the held token expired", async () => {
    const { view, provider, fetchToken } = await mountRoom();
    await reconnect(provider);

    vi.setSystemTime(Date.now() + TOKEN_TTL_MS - HELD_TOKEN_EXPIRY_MARGIN_MS);
    await reconnect(provider);

    expect(provider.sent).toEqual(["token-1", "token-2"]);
    expect(fetchToken).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it.each([RealtimeErrorCode.Unauthorized, RealtimeErrorCode.TokenExpired])(
    "mints once when %s refuses the held token, and not again when it refuses the fresh one",
    async (reason) => {
      const { view, provider, fetchToken } = await presentHeldToken();

      await refuse(provider, reason);
      expect(fetchToken).toHaveBeenCalledTimes(2);
      expect(provider.sent).toEqual(["token-1", "token-1", "token-2"]);

      await refuse(provider, reason);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(fetchToken).toHaveBeenCalledTimes(2);
      expect(provider.sent).toEqual(["token-1", "token-1", "token-2"]);
      expect(vi.getTimerCount()).toBe(0);
      view.unmount();
    }
  );

  it("re-mints at once when forbidden refuses the held token, and backs off when it refuses the fresh one", async () => {
    const { view, provider, fetchToken } = await presentHeldToken();

    await refuse(provider, RealtimeErrorCode.Forbidden);
    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(provider.sent.at(-1)).toBe("token-2");
    expect(vi.getTimerCount()).toBe(0);

    await refuse(provider, RealtimeErrorCode.Forbidden);
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });
    expect(fetchToken).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(fetchToken).toHaveBeenCalledTimes(3);
    expect(provider.sent.at(-1)).toBe("token-3");
    view.unmount();
  });

  it("keeps the held token, minting nothing, when a refusal outside the held-token set refuses it", async () => {
    const { view, provider, fetchToken } = await presentHeldToken();

    await refuse(provider, RealtimeErrorCode.RateLimited);
    await advance(60_000);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    await reconnect(provider);
    expect(provider.sent).toEqual(["token-1", "token-1", "token-1"]);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    view.unmount();
  });
});

describe("DocSyncRoom held-token renewal (ISS-13325)", () => {
  it("renews at 80% of the lifetime without touching the connection, and presents the renewed token next", async () => {
    const { view, provider, fetchToken } = await mountRoom();
    await reconnect(provider);
    provider.emit("authenticated");

    await advance(RENEW_AFTER_MS - 1);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(provider.calls).toEqual(["sendToken", "startSync"]);

    await reconnect(provider);
    expect(provider.sent).toEqual(["token-1", "token-2"]);
    expect(fetchToken).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it("mints nothing for a renewal that comes due while the socket is down", async () => {
    const { view, provider, fetchToken } = await mountRoom();
    provider.emit("authenticated");
    provider.socket.status = WebSocketStatus.Disconnected;

    await advance(RENEW_AFTER_MS);

    expect(fetchToken).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    view.unmount();
  });

  it("stops renewing when the provider disconnects", async () => {
    const { view, provider } = await mountRoom();
    provider.emit("authenticated");
    expect(vi.getTimerCount()).toBe(1);

    provider.emit("disconnect");

    expect(vi.getTimerCount()).toBe(0);
    view.unmount();
  });

  it.each([
    ["unavailable (503)", () => Promise.reject(answeredFailure(503))],
    ["rate limited (429)", () => Promise.reject(answeredFailure(429))],
    ["timed out (408)", () => Promise.reject(answeredFailure(408))],
    ["answered with a non-token", () => Promise.resolve({ token: 1 })],
  ])(
    "keeps the room and retries with backoff when the renewal is %s",
    async (_label, renewal) => {
      const { view, provider, fetchToken, state } = await mountRoom(renewal);
      provider.emit("authenticated");

      await advance(RENEW_AFTER_MS);
      expect(fetchToken).toHaveBeenCalledTimes(2);
      await advance(999);
      expect(fetchToken).toHaveBeenCalledTimes(2);
      await advance(1);
      expect(fetchToken).toHaveBeenCalledTimes(3);
      await advance(2000);
      expect(fetchToken).toHaveBeenCalledTimes(4);

      expect(state()?.failed).toBe(false);
      expect(provider.calls).not.toContain("disconnect");
      view.unmount();
    }
  );

  it("stops retrying a failed renewal when the provider disconnects", async () => {
    const { view, provider, fetchToken } = await mountRoom(() =>
      Promise.reject(answeredFailure(503))
    );
    provider.emit("authenticated");
    await advance(RENEW_AFTER_MS);
    expect(vi.getTimerCount()).toBe(1);

    provider.emit("disconnect");
    await advance(60_000);

    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    view.unmount();
  });

  it.each([401, 403, 404])(
    "fails the room and disconnects when the renewal is refused %s",
    async (status) => {
      const { view, provider, fetchToken, state } = await mountRoom(() =>
        Promise.reject(answeredFailure(status))
      );
      await reconnect(provider);
      provider.emit("authenticated");

      await advance(RENEW_AFTER_MS);

      expect(fetchToken).toHaveBeenCalledTimes(2);
      expect(state()?.failed).toBe(true);
      expect(provider.calls).toContain("disconnect");
      expect(vi.getTimerCount()).toBe(0);
      view.unmount();
    }
  );

  it("spreads a renewal already overdue at authentication instead of renewing at once", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const { view, provider, fetchToken } = await mountRoom();
    vi.setSystemTime(START + RENEW_AFTER_MS + 1000);

    provider.emit("authenticated");
    await advance(30_000 - 1);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    await advance(1);

    expect(fetchToken).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it("schedules nothing from a renewal that settles after unmount", async () => {
    let settle: (body: unknown) => void = () => undefined;
    const { view, provider, fetchToken } = await mountRoom(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        })
    );
    provider.emit("authenticated");
    await advance(RENEW_AFTER_MS);
    expect(fetchToken).toHaveBeenCalledTimes(2);

    view.unmount();
    await act(async () => {
      settle({ token: "late", expiresAt: Date.now() + TOKEN_TTL_MS });
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(vi.getTimerCount()).toBe(0);
  });

  it("disconnects nothing for a renewal refused after unmount", async () => {
    let fail: (error: unknown) => void = () => undefined;
    const { view, provider, fetchToken } = await mountRoom(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        })
    );
    provider.emit("authenticated");
    await advance(RENEW_AFTER_MS);
    expect(fetchToken).toHaveBeenCalledTimes(2);

    view.unmount();
    await act(async () => {
      fail(answeredFailure(403));
      await vi.advanceTimersByTimeAsync(0);
    });
    await advance(60_000);

    expect(vi.getTimerCount()).toBe(0);
    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(provider.calls).not.toContain("disconnect");
  });

  it("clears the renewal timer on unmount", async () => {
    const { view, provider } = await mountRoom();
    provider.emit("authenticated");
    expect(vi.getTimerCount()).toBe(1);

    view.unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});

type FakeProvider = (typeof providers)[number];

async function mountRoom(later?: () => Promise<unknown>) {
  let minted = 0;
  const mint = (): Promise<IssuedRealtimeToken> => {
    minted += 1;
    return Promise.resolve({
      token: `token-${minted}`,
      expiresAt: Date.now() + TOKEN_TTL_MS,
      url: URL,
    });
  };
  const fetchToken = vi.fn<DocSyncConfig["fetchToken"]>(() =>
    later !== undefined && minted > 0 ? later() : mint()
  );
  let state: DocSyncRoomState | undefined;
  function Probe() {
    state = useDocSyncRoom();
    return null;
  }
  const view = render(
    <DocSyncConfigContext.Provider value={config(fetchToken)}>
      <DocSyncRoom roomId={ROOM_ID}>
        <Probe />
      </DocSyncRoom>
    </DocSyncConfigContext.Provider>
  );
  await advance(0);
  const provider = providers[0];
  if (!provider) {
    throw new Error("no provider");
  }
  return { view, provider, fetchToken, state: () => state };
}

async function presentHeldToken() {
  const room = await mountRoom();
  await reconnect(room.provider);
  await reconnect(room.provider);
  return room;
}

async function reconnect(provider: FakeProvider) {
  await act(async () => {
    await provider.reconnect();
  });
}

async function refuse(provider: FakeProvider, reason: string) {
  await act(async () => {
    provider.emit("authenticationFailed", { reason });
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function answeredFailure(status: number): Error {
  return Object.assign(new Error(`status ${status}`), { status });
}

function config(fetchToken: DocSyncConfig["fetchToken"]): DocSyncConfig {
  return {
    fetchToken,
    self: { id: "user-1", color: "red" },
    resolveUser: () => undefined,
    mentionCandidates: [],
    maxMentionSuggestions: 6,
    renderMentionSuggestions: () => null,
  };
}

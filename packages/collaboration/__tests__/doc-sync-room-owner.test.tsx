// @vitest-environment jsdom

import type { DocSyncTokenResponse } from "@repo/realtime-contract/protocol";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type DocSyncConfig,
  DocSyncConfigContext,
} from "../client/doc-sync-config";
import { DocSyncRoom } from "../client/doc-sync-room";
import { providers } from "./support/fake-hocuspocus-provider";

vi.mock(
  "@hocuspocus/provider",
  () => import("./support/fake-hocuspocus-provider")
);

const ROOM_ID = "org-1:artifact:PRD-1";
const SERVICE_URL = "wss://doc-sync.example";
const OWNER_ZERO = `${SERVICE_URL}/o/0`;
const OWNER_TWO = `${SERVICE_URL}/o/2`;
const OWNER_THREE = `${SERVICE_URL}/o/3`;

beforeEach(() => {
  providers.length = 0;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("DocSyncRoom under owner routing (ISS-13642, arm B2)", () => {
  it("connects to the owner the first mint names", async () => {
    await mounted(() => Promise.resolve(minted({ ownerUrl: OWNER_ZERO })));

    expect(providers.map((provider) => provider.options.url)).toEqual([
      OWNER_ZERO,
    ]);
  });

  it("connects to the shared URL when the mint names no owner, as a client that predates the field does", async () => {
    await mounted(() => Promise.resolve(minted({})));

    expect(providers.map((provider) => provider.options.url)).toEqual([
      SERVICE_URL,
    ]);
  });

  it("mints again after a close and points the next connect at the owner the API now names", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_TWO }));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(providers[0]?.socket.configuration.url).toBe(OWNER_TWO);
    expect(providers).toHaveLength(1);
  });

  it("keeps its address when the API still names the same owner", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValue(minted({ ownerUrl: OWNER_ZERO }));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(providers[0]?.socket.configuration.url).toBe(OWNER_ZERO);
  });

  it("keeps its address when the mint after a close fails", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockRejectedValueOnce(new Error("offline"));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(providers[0]?.socket.configuration.url).toBe(OWNER_ZERO);
  });

  it("points the next connect at the shared URL when the mint after a close names no owner", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockResolvedValueOnce(minted({}));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(providers[0]?.socket.configuration.url).toBe(SERVICE_URL);
  });

  it("keeps its address when the mint after a close is not a token", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockResolvedValueOnce(minted({ token: "", ownerUrl: OWNER_TWO }));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(providers[0]?.socket.configuration.url).toBe(OWNER_ZERO);
  });

  it("mints once for closes that arrive while a re-mint is in flight", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValue(minted({ ownerUrl: OWNER_ZERO }));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(2);
  });

  it("looks an unchanged owner up again on each close that comes a full backoff step later", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValue(minted({ ownerUrl: OWNER_ZERO }));
    await mounted(fetchToken);

    for (let close = 0; close < 50; close += 1) {
      await act(async () => {
        providers[0]?.emit("close");
        await vi.advanceTimersByTimeAsync(60_000);
      });
    }

    expect(fetchToken).toHaveBeenCalledTimes(51);
  });

  it("looks an unchanged owner up at most once per backoff step, however many closes arrive", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValue(minted({ ownerUrl: OWNER_ZERO }));
    await mounted(fetchToken);

    for (let close = 0; close < 300; close += 1) {
      await act(async () => {
        providers[0]?.emit("close");
        await vi.advanceTimersByTimeAsync(100);
      });
    }

    expect(fetchToken).toHaveBeenCalledTimes(6);
  });

  it("points the next connect at a new owner a backoff step after a lookup named the same one", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_TWO }));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(1000);
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(3);
    expect(providers[0]?.socket.configuration.url).toBe(OWNER_TWO);
  });

  it("looks a new owner up again a backoff step after it closes before the room authenticates", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_TWO }))
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_THREE }));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchToken).toHaveBeenCalledTimes(2);
    expect(providers[0]?.socket.configuration.url).toBe(OWNER_TWO);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(3);
    expect(providers[0]?.socket.configuration.url).toBe(OWNER_THREE);
  });

  it("looks the owner up again for the first close after the room authenticates", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_TWO }));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
      providers[0]?.emit("authenticated");
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(3);
    expect(providers[0]?.socket.configuration.url).toBe(OWNER_TWO);
  });

  it("backs off a failed lookup before the next close may mint", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_TWO }));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchToken).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(3);
    expect(providers[0]?.socket.configuration.url).toBe(OWNER_TWO);
  });

  it("backs off a lookup whose answer is not a token, then looks again a step later", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockResolvedValueOnce(minted({ token: "", ownerUrl: OWNER_TWO }))
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_TWO }));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(1000);
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(3);
    expect(providers[0]?.socket.configuration.url).toBe(OWNER_TWO);
  });

  it("looks again on the next disconnection when a lookup answers after the room authenticates", async () => {
    let answer: (body: DocSyncTokenResponse) => void = () => undefined;
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          })
      )
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_TWO }));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
      providers[0]?.emit("authenticated");
      answer(minted({ ownerUrl: OWNER_TWO }));
      await vi.advanceTimersByTimeAsync(0);
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(3);
  });

  it("looks again on the next disconnection when a lookup fails after the room authenticates", async () => {
    let fail: (error: Error) => void = () => undefined;
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_ZERO }))
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          })
      )
      .mockResolvedValueOnce(minted({ ownerUrl: OWNER_TWO }));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
      providers[0]?.emit("authenticated");
      fail(new Error("offline"));
      await vi.advanceTimersByTimeAsync(0);
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(3);
    expect(providers[0]?.socket.configuration.url).toBe(OWNER_TWO);
  });

  it("times the backoff on a clock that a wall-clock step back does not move", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValue(minted({ ownerUrl: OWNER_ZERO }));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
      vi.setSystemTime(Date.now() - 3_600_000);
      await vi.advanceTimersByTimeAsync(1000);
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(3);
  });

  it("never mints on a close that arrives after the room unmounts", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValue(minted({ ownerUrl: OWNER_ZERO }));
    const view = await mounted(fetchToken);
    view.unmount();

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(1);
  });

  it("never mints on a close when the first mint named no owner", async () => {
    const fetchToken = vi
      .fn<DocSyncConfig["fetchToken"]>()
      .mockResolvedValue(minted({}));
    await mounted(fetchToken);

    await act(async () => {
      providers[0]?.emit("close");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchToken).toHaveBeenCalledTimes(1);
  });
});

async function mounted(fetchToken: DocSyncConfig["fetchToken"]) {
  const value: DocSyncConfig = {
    fetchToken,
    self: { id: "user-1", color: "red" },
    resolveUser: () => undefined,
    mentionCandidates: [],
    maxMentionSuggestions: 6,
    renderMentionSuggestions: () => null,
  };
  const view = render(
    <DocSyncConfigContext.Provider value={value}>
      <DocSyncRoom roomId={ROOM_ID}>{null}</DocSyncRoom>
    </DocSyncConfigContext.Provider>
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  return view;
}

function minted(extra: Partial<DocSyncTokenResponse>): DocSyncTokenResponse {
  return { token: "token-1", expiresAt: 1, url: SERVICE_URL, ...extra };
}

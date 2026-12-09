// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inboxQueryKeys } from "../../lib/inbox-query-keys";
import {
  INBOX_SIGNAL_COALESCE_MS,
  useInboxFreshness,
} from "../use-inbox-freshness";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";

type SignalsOptions = {
  onSignal: (signal: unknown) => void;
  onResync: () => void;
  poll?: () => Promise<void>;
};

const mocks = vi.hoisted(() => ({
  currentUser: {
    data: undefined as { id: string; organizationId: string } | undefined,
  },
  join: [] as Array<{ channel: string | null; options: SignalsOptions }>,
}));

vi.mock("../../../users/hooks/use-users", () => ({
  useCurrentUser: () => mocks.currentUser,
}));
vi.mock("../../../shared/realtime/use-signals", () => ({
  useSignals: (channel: string | null, options: SignalsOptions) => {
    mocks.join.push({ channel, options });
  },
}));

function setup(enabled = true) {
  const queryClient = new QueryClient();
  const refetch = vi
    .spyOn(queryClient, "refetchQueries")
    .mockResolvedValue(undefined);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const view = renderHook(() => useInboxFreshness({ enabled }), { wrapper });
  const latest = () => {
    const last = mocks.join.at(-1);
    if (!last) {
      throw new Error("useSignals was not called");
    }
    return last;
  };
  return { refetch, view, latest };
}

beforeEach(() => {
  mocks.join.length = 0;
  mocks.currentUser.data = { id: USER_ID, organizationId: ORG_ID };
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("useInboxFreshness", () => {
  it("joins only the caller's own notifications channel", () => {
    const { latest } = setup();
    expect(latest().channel).toBe(`notifications:${ORG_ID}:${USER_ID}`);
  });

  it("joins nothing until the current user is known", () => {
    mocks.currentUser.data = undefined;
    expect(setup().latest().channel).toBeNull();
  });

  it("joins nothing when disabled, so a flag-off surface opens no channel", () => {
    const { latest } = setup(false);
    expect(latest().channel).toBeNull();
    expect(latest().options.poll).toBeUndefined();
  });

  it("turns a burst of signals into one refetch of the inbox cache", async () => {
    const { refetch, latest } = setup();
    for (let i = 0; i < 10; i += 1) {
      latest().options.onSignal({});
    }
    expect(refetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(INBOX_SIGNAL_COALESCE_MS);
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(refetch).toHaveBeenCalledWith({
      queryKey: inboxQueryKeys.all,
      type: "active",
    });
  });

  it("refetches again for a signal after the window closed", async () => {
    const { refetch, latest } = setup();
    latest().options.onSignal({});
    await vi.advanceTimersByTimeAsync(INBOX_SIGNAL_COALESCE_MS);
    latest().options.onSignal({});
    await vi.advanceTimersByTimeAsync(INBOX_SIGNAL_COALESCE_MS);
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it("refetches on resync, because replay is off and a reconnect is a fresh session", () => {
    const { refetch, latest } = setup();
    latest().options.onResync();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("refetches from the fallback poll while the socket is not live", async () => {
    const { refetch, latest } = setup();
    await latest().options.poll?.();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("does not refetch for a signal still pending when the surface unmounts", async () => {
    const { refetch, latest, view } = setup();
    latest().options.onSignal({});
    view.unmount();
    await vi.advanceTimersByTimeAsync(INBOX_SIGNAL_COALESCE_MS * 2);
    expect(refetch).not.toHaveBeenCalled();
  });
});

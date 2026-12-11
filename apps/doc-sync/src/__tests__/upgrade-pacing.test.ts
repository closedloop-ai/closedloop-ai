import { Duplex } from "node:stream";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createUpgradePacing,
  SERVICE_UNAVAILABLE_UPGRADE_RESPONSE,
  UPGRADE_MAX_QUEUED,
  UPGRADE_MAX_WAIT_MS,
  UPGRADE_REFILL_PER_SECOND,
  type UpgradePacing,
} from "../auth/upgrade-pacing";
import { DocSyncCount } from "../telemetry/metrics";
import { metricSamples } from "./support/metric-samples";

const BURST = 2;
const REFILL_PER_SECOND = 4;
const SLOT_MS = 1000 / REFILL_PER_SECOND;
const MAX_WAIT_MS = 10_000;
const MAX_QUEUED = 100;
const HTTP_503_STATUS_LINE = /^HTTP\/1\.1 503 Service Unavailable\r\n/;

let info: ReturnType<typeof vi.spyOn<typeof log, "info">>;

beforeEach(() => {
  vi.useFakeTimers();
  info = vi.spyOn(log, "info").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Upgrade = {
  socket: Duplex;
  written: string[];
  state: "waiting" | "admitted" | "refused";
  rejection?: unknown;
};

function pacing(
  limit: Partial<Parameters<typeof createUpgradePacing>[0]> = {}
): UpgradePacing {
  return createUpgradePacing({
    burst: BURST,
    refillPerSecond: REFILL_PER_SECOND,
    maxWaitMs: MAX_WAIT_MS,
    maxQueued: MAX_QUEUED,
    ...limit,
  });
}

function upgrade(paced: UpgradePacing, admitted: Upgrade[] = []): Upgrade {
  const written: string[] = [];
  const socket = new Duplex({
    read: () => undefined,
    write: (chunk, _encoding, done) => {
      written.push(String(chunk));
      done();
    },
  });
  const each: Upgrade = { socket, written, state: "waiting" };
  paced.onUpgrade({ socket }).then(
    () => {
      each.state = "admitted";
      admitted.push(each);
    },
    (rejection: unknown) => {
      each.state = "refused";
      each.rejection = rejection;
    }
  );
  return each;
}

function refusals(): number {
  return metricSamples(info).filter(
    ({ metric }) => metric === DocSyncCount.UpgradesRefused
  ).length;
}

describe("createUpgradePacing", () => {
  it("admits the next three in arrival order, one per slot", async () => {
    const paced = pacing();
    const admitted: Upgrade[] = [];
    const upgrades = Array.from({ length: BURST + 3 }, () =>
      upgrade(paced, admitted)
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(admitted).toHaveLength(BURST);

    await vi.advanceTimersByTimeAsync(SLOT_MS - 1);
    expect(admitted).toHaveLength(BURST);
    await vi.advanceTimersByTimeAsync(1);
    expect(admitted).toHaveLength(BURST + 1);
    await vi.advanceTimersByTimeAsync(SLOT_MS);
    expect(admitted).toHaveLength(BURST + 2);
    await vi.advanceTimersByTimeAsync(SLOT_MS);

    expect(admitted).toEqual(upgrades);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["closes", (socket: Duplex) => socket.destroy()],
    ["ends", (socket: Duplex) => socket.emit("end")],
    ["resets", (socket: Duplex) => socket.destroy(new Error("ECONNRESET"))],
  ])(
    "skips a waiter whose socket %s, freeing no extra slot",
    async (_, goes) => {
      const paced = pacing();
      for (let i = 0; i < BURST; i++) {
        upgrade(paced);
      }
      const closing = upgrade(paced);
      const next = upgrade(paced);

      goes(closing.socket);
      await vi.advanceTimersByTimeAsync(SLOT_MS - 1);
      expect(closing.state).toBe("refused");
      expect(closing.rejection).toBeUndefined();
      expect(next.state).toBe("waiting");

      await vi.advanceTimersByTimeAsync(1);
      expect(next.state).toBe("admitted");
      const later = upgrade(paced);
      await vi.advanceTimersByTimeAsync(SLOT_MS - 1);
      expect(later.state).toBe("waiting");
      await vi.advanceTimersByTimeAsync(1);
      expect(later.state).toBe("admitted");
      expect(closing.written).toEqual([]);
      expect(refusals()).toBe(0);
    }
  );

  it("clears the pending slot timer when the only waiter's socket closes", async () => {
    const paced = pacing({ burst: 1 });
    upgrade(paced);
    const only = upgrade(paced);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);

    only.socket.destroy();
    await vi.advanceTimersByTimeAsync(0);

    expect(only.state).toBe("refused");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("answers a waiter 503 at the maximum wait, rejecting with no value", async () => {
    const maxWaitMs = 2000;
    const paced = pacing({ burst: 1, refillPerSecond: 0.1, maxWaitMs });
    upgrade(paced);
    const waiting = upgrade(paced);

    await vi.advanceTimersByTimeAsync(maxWaitMs - 1);
    expect(waiting.state).toBe("waiting");
    expect(waiting.written).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(waiting.state).toBe("refused");
    expect(waiting.rejection).toBeUndefined();
    expect(waiting.written).toEqual([SERVICE_UNAVAILABLE_UPGRADE_RESPONSE]);
    expect(waiting.written[0]).toMatch(HTTP_503_STATUS_LINE);
    expect(refusals()).toBe(1);
    expect(waiting.socket.destroyed).toBe(true);
  });

  it("answers 503 at once an upgrade arriving while the queue is full, and queues again once one leaves", async () => {
    const paced = pacing({ burst: 1, maxQueued: 2 });
    upgrade(paced);
    const waiting = [upgrade(paced), upgrade(paced)];
    const overflow = upgrade(paced);
    await vi.advanceTimersByTimeAsync(0);

    expect(overflow.state).toBe("refused");
    expect(overflow.rejection).toBeUndefined();
    expect(overflow.written).toEqual([SERVICE_UNAVAILABLE_UPGRADE_RESPONSE]);
    expect(overflow.socket.destroyed).toBe(true);
    expect(refusals()).toBe(1);
    for (const each of waiting) {
      expect(each.state).toBe("waiting");
    }

    await vi.advanceTimersByTimeAsync(SLOT_MS);
    expect(waiting[0]?.state).toBe("admitted");
    const requeued = upgrade(paced);
    await vi.advanceTimersByTimeAsync(0);
    expect(requeued.state).toBe("waiting");
    expect(refusals()).toBe(1);
  });

  it("queues at least as many upgrades as the maximum wait can admit (PLN-2242)", () => {
    expect(UPGRADE_MAX_QUEUED).toBeGreaterThanOrEqual(
      (UPGRADE_REFILL_PER_SECOND * UPGRADE_MAX_WAIT_MS) / 1000
    );
  });

  it("close() answers every waiter 503 and leaves no timer pending", async () => {
    const paced = pacing({ burst: 1 });
    upgrade(paced);
    const waiting = [upgrade(paced), upgrade(paced), upgrade(paced)];
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);

    paced.close();
    const afterClose = upgrade(paced);
    await vi.advanceTimersByTimeAsync(0);

    for (const each of [...waiting, afterClose]) {
      expect(each.state).toBe("refused");
      expect(each.written).toEqual([SERVICE_UNAVAILABLE_UPGRADE_RESPONSE]);
    }
    expect(refusals()).toBe(waiting.length + 1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

import { randomBytes } from "node:crypto";
import { request } from "node:http";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { OIDC_CONFIG } from "@repo/http-service/test-support/oidc-fixture";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  UPGRADE_MAX_QUEUED,
  type UpgradePacingLimit,
} from "../auth/upgrade-pacing";
import { DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS } from "../env";
import { SHUTDOWN_DEADLINE_EXCEEDED_EVENT } from "../lifecycle/shutdown";
import { createDocSyncServer } from "../server";
import { DocSyncCount } from "../telemetry/metrics";
import { PUBLIC_KEYS } from "../test-support/test-tokens";
import { waitFor } from "./integration/test-schema";
import { memoryStorage } from "./support/memory-storage";
import { metricSamples } from "./support/metric-samples";

const ALLOWED_ORIGIN = "https://app.doc-sync.test";
const DISALLOWED_ORIGIN = "https://elsewhere.doc-sync.test";
const HTTP_SWITCHING_PROTOCOLS = 101;
const HTTP_FORBIDDEN = 403;
const HTTP_SERVICE_UNAVAILABLE = 503;
const WAIT_MS = 10_000;
const TEST_TIMEOUT_MS = 30_000;
const NO_REFILL_PER_SECOND = 1 / 3600;
const FAKE_STEP_MS = 10;
const MAX_TURNS = 5000;

let started: ReturnType<typeof createDocSyncServer> | undefined;
let port = 0;
let info: ReturnType<typeof vi.spyOn<typeof log, "info">>;
const providers: HocuspocusProvider[] = [];
let arrivals = 0;
const accepted: number[] = [];

beforeEach(() => {
  info = vi.spyOn(log, "info").mockImplementation(() => undefined);
  arrivals = 0;
  accepted.length = 0;
});

afterEach(async () => {
  vi.useRealTimers();
  for (const each of providers.splice(0)) {
    each.configuration.websocketProvider.destroy();
    each.destroy();
  }
  await started?.shutdown();
  started = undefined;
  vi.restoreAllMocks();
});

async function start(
  upgradePacing: Omit<UpgradePacingLimit, "maxQueued">
): Promise<void> {
  started = createDocSyncServer(
    {
      port: 0,
      shutdownDeadlineMs: DEFAULT_DOC_SYNC_SHUTDOWN_DEADLINE_MS,
      tokenPublicKeys: PUBLIC_KEYS,
      allowedOrigins: [ALLOWED_ORIGIN],
      internalOidc: OIDC_CONFIG,
    },
    memoryStorage().storage,
    {
      onAuthenticate: () => Promise.resolve(),
      flushLogs: () => Promise.resolve(),
      upgradePacing: { ...upgradePacing, maxQueued: UPGRADE_MAX_QUEUED },
      extensions: [
        {
          onUpgrade: () => {
            accepted.push(Date.now());
            return Promise.resolve();
          },
        },
      ],
    }
  );
  await started.server.listen();
  started.server.httpServer.on("upgrade", () => {
    arrivals += 1;
  });
  port = started.server.address.port;
}

function open(
  name: string,
  token: () => string = () => "any-token"
): HocuspocusProvider {
  const provider = new HocuspocusProvider({
    url: `ws://127.0.0.1:${port}`,
    name,
    token,
  });
  providers.push(provider);
  return provider;
}

function rawUpgrade(origin?: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const upgrade = request({
      host: "127.0.0.1",
      port,
      path: "/",
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        ...(origin === undefined ? {} : { Origin: origin }),
      },
    });
    upgrade.on("response", (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    upgrade.on("upgrade", (_response, socket) => {
      socket.destroy();
      resolve(HTTP_SWITCHING_PROTOCOLS);
    });
    upgrade.on("error", reject);
    upgrade.end();
  });
}

function refusals(): number {
  return metricSamples(info).filter(
    ({ metric }) => metric === DocSyncCount.UpgradesRefused
  ).length;
}

async function pump(
  check: () => boolean,
  description: string,
  stepMs: number
): Promise<void> {
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    if (check()) {
      return;
    }
    await vi.advanceTimersByTimeAsync(stepMs);
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`gave up waiting for ${description}`);
}

describe("upgrade pacing through createDocSyncServer", () => {
  it(
    "admits the burst at once and the rest one per slot, and every provider syncs",
    async () => {
      const burst = 2;
      const refillPerSecond = 5;
      const count = 10;
      vi.useFakeTimers({
        toFake: [
          "setTimeout",
          "clearTimeout",
          "setInterval",
          "clearInterval",
          "Date",
        ],
      });
      await start({ burst, refillPerSecond, maxWaitMs: WAIT_MS });

      const opened = Array.from({ length: count }, (_, index) =>
        open(`doc-${index}`)
      );
      await pump(() => arrivals === count, "every upgrade to arrive", 0);
      await pump(
        () => opened.every((provider) => provider.isSynced),
        "every provider to sync",
        FAKE_STEP_MS
      );

      const first = accepted[0] ?? Number.NaN;
      const slotMs = 1000 / refillPerSecond;
      expect(accepted.map((at) => at - first)).toEqual(
        Array.from(
          { length: count },
          (_, index) => Math.max(0, index - burst + 1) * slotMs
        )
      );
      expect(refusals()).toBe(0);
    },
    TEST_TIMEOUT_MS
  );

  it(
    "answers an upgrade 503 past the maximum wait; the provider retries, syncs, and asks for a token only once open",
    async () => {
      await start({ burst: 1, refillPerSecond: 1, maxWaitMs: 200 });
      const first = open("doc-first");
      await waitFor(
        () => first.isSynced,
        "the first provider to sync",
        WAIT_MS
      );
      let tokenCalls = 0;
      let opens = 0;
      let closes = 0;

      const paced = open("doc-paced", () => {
        tokenCalls += 1;
        return "any-token";
      });
      paced.on("open", () => {
        opens += 1;
      });
      paced.on("close", () => {
        closes += 1;
      });
      await waitFor(
        () => paced.isSynced,
        "the paced provider to sync",
        WAIT_MS
      );

      expect(refusals()).toBeGreaterThan(0);
      expect(closes).toBeGreaterThan(0);
      expect(opens).toBe(1);
      expect(tokenCalls).toBe(opens);
    },
    TEST_TIMEOUT_MS
  );

  it(
    "answers a disallowed Origin 403 without spending a slot",
    async () => {
      await start({
        burst: 1,
        refillPerSecond: NO_REFILL_PER_SECOND,
        maxWaitMs: WAIT_MS,
      });

      await expect(rawUpgrade(DISALLOWED_ORIGIN)).resolves.toBe(HTTP_FORBIDDEN);
      await expect(rawUpgrade(ALLOWED_ORIGIN)).resolves.toBe(
        HTTP_SWITCHING_PROTOCOLS
      );

      expect(accepted).toHaveLength(1);
      expect(refusals()).toBe(0);
    },
    TEST_TIMEOUT_MS
  );

  it(
    "answers queued upgrades 503 at shutdown, inside the shutdown deadline",
    async () => {
      const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
      await start({
        burst: 1,
        refillPerSecond: NO_REFILL_PER_SECOND,
        maxWaitMs: TEST_TIMEOUT_MS * 2,
      });
      await expect(rawUpgrade()).resolves.toBe(HTTP_SWITCHING_PROTOCOLS);
      const queued = [rawUpgrade(), rawUpgrade()];
      await waitFor(() => arrivals === 3, "the queued upgrades", WAIT_MS);

      await started?.shutdown();

      await expect(Promise.all(queued)).resolves.toEqual([
        HTTP_SERVICE_UNAVAILABLE,
        HTTP_SERVICE_UNAVAILABLE,
      ]);
      expect(refusals()).toBe(2);
      expect(
        error.mock.calls.filter(
          ([, fields]) =>
            (fields as { event?: string } | undefined)?.event ===
            SHUTDOWN_DEADLINE_EXCEEDED_EVENT
        )
      ).toEqual([]);
    },
    TEST_TIMEOUT_MS
  );
});

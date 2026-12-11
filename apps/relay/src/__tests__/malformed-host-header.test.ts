import { connect } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { reserveTestPort } from "./helpers/reserve-test-port.js";

const TEST_PORT = await reserveTestPort(31_000, 1500);
const TEST_SECRET = "test-internal-secret";
const TEST_API_URL = "http://127.0.0.1:19877";
const ORIGINAL_ENV = { ...process.env };

const RAW_SOCKET_TIMEOUT_MS = 5000;

const ONE_REQUEST_CASE_TIMEOUT_MS = RAW_SOCKET_TIMEOUT_MS * 2;
const TWO_REQUEST_CASE_TIMEOUT_MS = RAW_SOCKET_TIMEOUT_MS * 4;

const STATUS_400_LINE = /^HTTP\/1\.1 400\b/;
const STATUS_200_LINE = /^HTTP\/1\.1 200\b/;

const ORIGIN_FORM_TARGET = "/health";
const ABSOLUTE_FORM_TARGET = "http://relay.internal/health";

let stopRelay: (() => Promise<void>) | null = null;

vi.mock("socket.io", () => ({
  Server: class MockServer {
    engine = { on: vi.fn() };
    of() {
      return { use: vi.fn(), on: vi.fn() };
    }
    close() {
      return Promise.resolve();
    }
  },
}));

beforeAll(async () => {
  process.env.INTERNAL_API_SECRET = TEST_SECRET;
  process.env.RELAY_PORT = String(TEST_PORT);
  process.env.CLOSEDLOOP_API_URL = TEST_API_URL;

  const relayModule = await import("../index");
  await relayModule.startRelayServer("127.0.0.1");
  stopRelay = relayModule.stopRelayServer;
}, 30_000);

afterAll(async () => {
  if (stopRelay) {
    await stopRelay();
  }
  process.env = { ...ORIGINAL_ENV };
});

function rawHealthRequest(
  hostHeader: string,
  requestTarget = ORIGIN_FORM_TARGET
): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(TEST_PORT, "127.0.0.1", () => {
      socket.write(
        `GET ${requestTarget} HTTP/1.1\r\nHost: ${hostHeader}\r\nConnection: close\r\n\r\n`
      );
    });

    let received = "";
    socket.setTimeout(RAW_SOCKET_TIMEOUT_MS, () => {
      socket.destroy(
        new Error(`No response for Host: ${JSON.stringify(hostHeader)}`)
      );
    });
    socket.on("data", (chunk: Buffer) => {
      received += chunk.toString("utf8");
    });
    socket.on("close", () => resolve(received));
    socket.on("error", reject);
  });
}

const MALFORMED_HOSTS: readonly [string, string][] = [
  ["unclosed IPv6 bracket", "["],
  ["space inside the authority", "a b"],
  ["non-numeric port", "host:abc"],
  ["empty Host header", ""],
];

describe("malformed Host header", () => {
  it.each(MALFORMED_HOSTS)(
    "answers 400 and leaves the process serving — %s",
    async (_label, hostHeader) => {
      const response = await rawHealthRequest(hostHeader);

      expect(response).toMatch(STATUS_400_LINE);
      expect(response).toContain('{"error":"Invalid request"}');

      const afterwards = await rawHealthRequest(`127.0.0.1:${TEST_PORT}`);
      expect(afterwards).toMatch(STATUS_200_LINE);
      expect(afterwards).toContain('"status":"ok"');
    },
    TWO_REQUEST_CASE_TIMEOUT_MS
  );
});

const WELL_FORMED_HOSTS: readonly [string, string][] = [
  ["bare hostname", "relay.internal"],
  ["hostname with port", "relay.internal:3020"],
  ["IPv6 literal with port", "[::1]:3020"],
];

describe("well-formed Host header", () => {
  it.each(WELL_FORMED_HOSTS)(
    "still routes /health to 200 — %s",
    async (_label, hostHeader) => {
      const response = await rawHealthRequest(hostHeader);

      expect(response).toMatch(STATUS_200_LINE);
      expect(response).toContain('"status":"ok"');
    },
    ONE_REQUEST_CASE_TIMEOUT_MS
  );
});

describe("malformed Host header with an absolute-form request target", () => {
  it.each(MALFORMED_HOSTS)(
    "still answers 400 and leaves the process serving — %s",
    async (_label, hostHeader) => {
      const response = await rawHealthRequest(hostHeader, ABSOLUTE_FORM_TARGET);

      expect(response).toMatch(STATUS_400_LINE);
      expect(response).toContain('{"error":"Invalid request"}');

      const afterwards = await rawHealthRequest(`127.0.0.1:${TEST_PORT}`);
      expect(afterwards).toMatch(STATUS_200_LINE);
      expect(afterwards).toContain('"status":"ok"');
    },
    TWO_REQUEST_CASE_TIMEOUT_MS
  );

  it(
    "routes by pathname when that same target carries a well-formed Host",
    async () => {
      const response = await rawHealthRequest(
        "relay.internal",
        ABSOLUTE_FORM_TARGET
      );

      expect(response).toMatch(STATUS_200_LINE);
      expect(response).toContain('"status":"ok"');
    },
    ONE_REQUEST_CASE_TIMEOUT_MS
  );
});

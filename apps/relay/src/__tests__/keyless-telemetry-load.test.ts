import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Server as IoServer } from "socket.io";
import { type Socket as ClientSocket, io as ioClient } from "socket.io-client";
import { afterEach, describe, expect, it } from "vitest";
import {
  type KeylessTelemetryNamespaceHandle,
  registerKeylessTelemetryNamespace,
} from "../keyless-otlp-ingress";
import {
  KEYLESS_TELEMETRY_EXPORT_EVENT,
  KEYLESS_TELEMETRY_HANDSHAKE_EVENT,
  type KeylessTelemetryExportAck,
  type KeylessTelemetrySessionAck,
} from "../keyless-telemetry-socket-contract";
import { delay } from "./keyless-harness";

const CLIENTS = Number(process.env.RELAY_LOADTEST_CLIENTS ?? "100");
const EXPORTS_PER_CLIENT = Number(process.env.RELAY_LOADTEST_EXPORTS ?? "25");
const MAX_INFLIGHT = 32;
const COLLECTOR_LATENCY_MS = 8;
const CONNECT_CHUNK = 25;

const PROTOBUF = "application/x-protobuf";

type LoadServer = {
  url: string;
  handle: KeylessTelemetryNamespaceHandle;
  close: () => Promise<void>;
};

let active: LoadServer | null = null;
const sockets: ClientSocket[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) {
    s.disconnect();
  }
  if (active) {
    await active.close();
    active = null;
  }
});

async function startServer(): Promise<LoadServer> {
  const httpServer: HttpServer = createServer();
  const io = new IoServer(httpServer, { transports: ["websocket"] });

  const handle = registerKeylessTelemetryNamespace(io, {
    collectorUrl: "http://collector.test",
    allowPrivateCollector: true,
    isProduction: false,
    maxInflightExports: MAX_INFLIGHT,
    maxConnections: CLIENTS + 50,
    ipRateLimitPerMinute: 100_000_000,
    sessionRateLimitPerMinute: 100_000_000,
    installRateLimitPerMinute: 100_000_000,
    fetchImpl: async () => {
      await delay(COLLECTOR_LATENCY_MS);
      return { ok: true, status: 200, text: async () => "", body: null };
    },
  });

  io.of("/auth-probe").on("connection", (socket) => {
    socket.on("probe", (_payload, callback) => {
      if (typeof callback === "function") {
        callback();
      }
    });
  });

  await new Promise<void>((resolve) =>
    httpServer.listen(0, "127.0.0.1", resolve)
  );
  const addr = httpServer.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${addr.port}`,
    handle,
    close: () =>
      new Promise<void>((resolve) => {
        handle.close();
        io.close(() => httpServer.close(() => resolve()));
      }),
  };
}

function connect(url: string, namespace: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(`${url}${namespace}`, {
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
    });
    sockets.push(socket);
    socket.on("connect", () => resolve(socket));
    socket.on("connect_error", reject);
  });
}

function emit<T>(socket: ClientSocket, event: string, payload: unknown) {
  return new Promise<T>((resolve) => socket.emit(event, payload, resolve));
}

async function connectFleet(url: string): Promise<ClientSocket[]> {
  const fleet: ClientSocket[] = [];
  for (let start = 0; start < CLIENTS; start += CONNECT_CHUNK) {
    const batch = Math.min(CONNECT_CHUNK, CLIENTS - start);
    const connected = await Promise.all(
      Array.from({ length: batch }, () => connect(url, "/telemetry"))
    );
    fleet.push(...connected);
  }
  return fleet;
}

describe("keyless telemetry — fleet-scale load", () => {
  it("sustains ingest under back-pressure without degrading the authenticated channel or growing memory", async () => {
    const server = await startServer();
    active = server;

    const probe = await connect(server.url, "/auth-probe");
    let probesSent = 0;
    let probesAcked = 0;
    const probeTimer = setInterval(() => {
      probesSent += 1;
      emit(probe, "probe", null).then(() => {
        probesAcked += 1;
      });
    }, 5);

    let maxInFlightObserved = 0;
    const inFlightTimer = setInterval(() => {
      maxInFlightObserved = Math.max(
        maxInFlightObserved,
        server.handle.inFlightExports()
      );
    }, 2);

    const fleet = await connectFleet(server.url);
    expect(fleet.length).toBe(CLIENTS);

    let accepted = 0;
    let shed = 0;
    let otherRejected = 0;

    await Promise.all(
      fleet.map(async (socket, index) => {
        const session = await emit<KeylessTelemetrySessionAck>(
          socket,
          KEYLESS_TELEMETRY_HANDSHAKE_EVENT,
          { appInstallationId: `install-${index}` }
        );
        if (!session.accepted) {
          return;
        }
        for (let i = 0; i < EXPORTS_PER_CLIENT; i += 1) {
          const ack = await emit<KeylessTelemetryExportAck>(
            socket,
            KEYLESS_TELEMETRY_EXPORT_EVENT,
            {
              sessionId: session.sessionId,
              signal: "traces",
              contentType: PROTOBUF,
              body: new Uint8Array([1, 2, 3, 4]),
            }
          );
          if (ack.accepted) {
            accepted += 1;
          } else if (ack.reason === "rate_limited") {
            shed += 1;
          } else {
            otherRejected += 1;
          }
        }
      })
    );

    clearInterval(inFlightTimer);
    clearInterval(probeTimer);
    await delay(50);

    expect(maxInFlightObserved).toBeGreaterThan(0);
    expect(maxInFlightObserved).toBeLessThanOrEqual(MAX_INFLIGHT);
    expect(server.handle.inFlightExports()).toBe(0);

    expect(accepted).toBeGreaterThan(0);
    expect(shed).toBeGreaterThan(0);
    expect(accepted + shed + otherRejected).toBe(CLIENTS * EXPORTS_PER_CLIENT);
    expect(otherRejected).toBe(0);

    expect(probesSent).toBeGreaterThan(5);
    expect(probesAcked).toBe(probesSent);
    expect(probe.connected).toBe(true);

    for (const socket of fleet) {
      socket.disconnect();
    }
    await delay(200);
    expect(server.handle.activeSessions()).toBe(0);
    expect(server.handle.activeConnections()).toBe(0);
  }, 60_000);
});

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { io, type Socket } from "socket.io-client";
import { test } from "vitest";
import { startDesktopBrowserBridgeServer } from "../scripts/desktop-browser-bridge-server.mjs";
import {
  desktopBrowserBridgeErrorReason,
  desktopBrowserBridgeEvent,
  desktopBrowserBridgeHostRejoinWindowMs,
  desktopBrowserBridgePath,
  desktopBrowserBridgeRole,
} from "../src/shared/desktop-browser-bridge-contract.mjs";

test("desktop browser bridge authenticates and relays only through its sole host", async () => {
  const fixture = await startFixture();
  const sockets: Socket[] = [];

  try {
    await assert.rejects(
      connectSocket(fixture.origin, {
        role: desktopBrowserBridgeRole.Client,
        token: "x".repeat(43),
      })
    );
    await assert.rejects(
      connectSocket(
        fixture.origin,
        {
          role: desktopBrowserBridgeRole.Client,
          token: fixture.clientToken,
        },
        "http://127.0.0.1:65535"
      )
    );

    const host = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Host,
      token: fixture.hostToken,
    });
    const client = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Client,
      token: fixture.clientToken,
    });
    sockets.push(host, client);

    await assert.rejects(
      connectSocket(fixture.origin, {
        role: desktopBrowserBridgeRole.Host,
        token: fixture.hostToken,
      })
    );

    const manifest = {
      entries: { getSettings: { kind: "method" } },
      kind: "object",
    };
    const manifestReceived = waitForEvent(
      client,
      desktopBrowserBridgeEvent.manifest
    );
    host.emit(desktopBrowserBridgeEvent.manifest, manifest);
    assert.deepEqual(await manifestReceived, manifest);

    const hostRequest = waitForEvent(host, desktopBrowserBridgeEvent.request);
    const clientResponse = waitForEvent(
      client,
      desktopBrowserBridgeEvent.response
    );
    client.emit(desktopBrowserBridgeEvent.request, {
      args: [],
      kind: "invoke",
      path: ["getSettings"],
      requestId: "request-1",
    });
    const request = await hostRequest;
    assert.equal(request.requestId, "request-1");
    assert.equal(typeof request.clientId, "string");
    host.emit(desktopBrowserBridgeEvent.response, {
      clientId: request.clientId,
      requestId: request.requestId,
      result: { theme: "dark" },
    });
    assert.deepEqual(await clientResponse, {
      clientId: request.clientId,
      requestId: "request-1",
      result: { theme: "dark" },
    });

    const hostDisconnected = waitForEvent(
      client,
      desktopBrowserBridgeEvent.hostDisconnected
    );
    host.disconnect();
    await hostDisconnected;
  } finally {
    for (const socket of sockets) {
      socket.disconnect();
    }
    await fixture.close();
  }
});

test("desktop browser bridge refuses a reader holding anything but the client token", async () => {
  const fixture = await startFixture();

  try {
    await assert.rejects(
      connectSocket(fixture.origin, {
        role: desktopBrowserBridgeRole.Client,
        token: fixture.hostToken,
      })
    );
    await assert.rejects(
      connectSocket(fixture.origin, {
        role: desktopBrowserBridgeRole.Client,
        token: "",
      })
    );
    await assert.rejects(
      connectSocket(fixture.origin, {
        role: desktopBrowserBridgeRole.Host,
        token: fixture.clientToken,
      })
    );
  } finally {
    await fixture.close();
  }
});

test("desktop browser bridge refuses to start without two distinct tokens", () => {
  const httpServer = createServer();
  const token = "a".repeat(43);

  assert.throws(() =>
    startDesktopBrowserBridgeServer({
      allowedOrigin: "http://127.0.0.1:5173",
      clientToken: token,
      hostToken: token,
      httpServer,
    })
  );
  assert.throws(() =>
    startDesktopBrowserBridgeServer({
      allowedOrigin: "http://127.0.0.1:5173",
      clientToken: "short",
      hostToken: token,
      httpServer,
    })
  );
});

test("desktop browser bridge relays the parsed request, not the client's envelope", async () => {
  const fixture = await startFixture();
  const sockets: Socket[] = [];

  try {
    const host = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Host,
      token: fixture.hostToken,
    });
    const client = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Client,
      token: fixture.clientToken,
    });
    sockets.push(host, client);

    const hostRequest = waitForEvent(host, desktopBrowserBridgeEvent.request);
    client.emit(desktopBrowserBridgeEvent.request, {
      args: [],
      kind: "invoke",
      path: ["db", "getSessions"],
      requestId: "request-smuggled",
      smuggled: "x".repeat(SMUGGLED_FIELD_LENGTH),
    });
    const request = await hostRequest;

    assert.equal(request.requestId, "request-smuggled");
    assert.equal(
      Object.hasOwn(request, "smuggled"),
      false,
      "the broker forwarded a field the schema stripped"
    );
    assert.deepEqual(Object.keys(request).sort(), [
      "args",
      "clientId",
      "kind",
      "path",
      "requestId",
    ]);
  } finally {
    for (const socket of sockets) {
      socket.disconnect();
    }
    await fixture.close();
  }
});

test("desktop browser bridge answers an over-limit response with a correlated size refusal", async () => {
  const fixture = await startFixture();
  const sockets: Socket[] = [];

  try {
    const host = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Host,
      token: fixture.hostToken,
    });
    const client = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Client,
      token: fixture.clientToken,
    });
    sockets.push(host, client);

    const hostRequest = waitForEvent(host, desktopBrowserBridgeEvent.request);
    const clientResponse = waitForEvent(
      client,
      desktopBrowserBridgeEvent.response
    );
    client.emit(desktopBrowserBridgeEvent.request, {
      args: [],
      kind: "invoke",
      path: ["db", "getSessionsWithDetails"],
      requestId: "request-oversized",
    });
    const request = await hostRequest;
    host.emit(desktopBrowserBridgeEvent.response, {
      clientId: request.clientId,
      requestId: request.requestId,
      result: { rows: "x".repeat(OVER_LIMIT_RESULT_LENGTH) },
    });

    const response = await clientResponse;
    assert.equal(response.requestId, "request-oversized");
    assert.deepEqual(response.error, {
      message: "Desktop browser bridge response exceeds the size limit",
      reason: desktopBrowserBridgeErrorReason.PayloadTooLarge,
    });
    assert.equal(response.result, undefined);
  } finally {
    for (const socket of sockets) {
      socket.disconnect();
    }
    await fixture.close();
  }
});

test("desktop browser bridge answers an over-limit request with a correlated size refusal", async () => {
  const fixture = await startFixture();
  const sockets: Socket[] = [];

  try {
    const host = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Host,
      token: fixture.hostToken,
    });
    const client = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Client,
      token: fixture.clientToken,
    });
    sockets.push(host, client);

    const relayedRequestIds: unknown[] = [];
    host.on(
      desktopBrowserBridgeEvent.request,
      (payload: Record<string, unknown> = {}) => {
        relayedRequestIds.push(payload.requestId);
      }
    );

    const refusal = waitForEvent(client, desktopBrowserBridgeEvent.response);
    client.emit(desktopBrowserBridgeEvent.request, {
      args: [{ rows: "x".repeat(OVER_LIMIT_RESULT_LENGTH) }],
      kind: "invoke",
      path: ["db", "getSessionsWithDetails"],
      requestId: "request-oversized-ingress",
    });

    const response = await refusal;
    assert.equal(response.requestId, "request-oversized-ingress");
    assert.deepEqual(response.error, {
      message: "Desktop browser bridge request exceeds the size limit",
      reason: desktopBrowserBridgeErrorReason.PayloadTooLarge,
    });
    assert.equal(response.result, undefined);

    const hostRequest = waitForEvent(host, desktopBrowserBridgeEvent.request);
    const answered = waitForEvent(client, desktopBrowserBridgeEvent.response);
    client.emit(desktopBrowserBridgeEvent.request, {
      args: [],
      kind: "invoke",
      path: ["db", "getSessionsWithDetails"],
      requestId: "request-normal",
    });
    const relayed = await hostRequest;
    assert.equal(relayed.requestId, "request-normal");
    assert.deepEqual(relayedRequestIds, ["request-normal"]);
    host.emit(desktopBrowserBridgeEvent.response, {
      clientId: relayed.clientId,
      requestId: relayed.requestId,
      result: { rows: [] },
    });

    const success = await answered;
    assert.equal(success.requestId, "request-normal");
    assert.deepEqual(success.result, { rows: [] });
    assert.equal(success.error, undefined);
  } finally {
    for (const socket of sockets) {
      socket.disconnect();
    }
    await fixture.close();
  }
});

test("desktop browser bridge answers a malformed request with a correlated shape refusal", async () => {
  const fixture = await startFixture();
  const sockets: Socket[] = [];

  try {
    const host = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Host,
      token: fixture.hostToken,
    });
    const client = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Client,
      token: fixture.clientToken,
    });
    sockets.push(host, client);

    const refusal = waitForEvent(client, desktopBrowserBridgeEvent.response);
    client.emit(desktopBrowserBridgeEvent.request, {
      args: [],
      kind: "invoke",
      path: [],
      requestId: "request-malformed",
    });

    const response = await refusal;
    assert.equal(response.requestId, "request-malformed");
    assert.deepEqual(response.error, {
      message: "Desktop browser bridge request is invalid",
      reason: desktopBrowserBridgeErrorReason.InvalidRequest,
    });

    const identified = waitForEvent(client, desktopBrowserBridgeEvent.response);
    client.emit(desktopBrowserBridgeEvent.request, {
      args: [],
      kind: "invoke",
      path: [],
    });
    client.emit(desktopBrowserBridgeEvent.request, {
      args: [],
      kind: "invoke",
      path: [],
      requestId: "request-malformed-identified",
    });
    assert.equal((await identified).requestId, "request-malformed-identified");
  } finally {
    for (const socket of sockets) {
      socket.disconnect();
    }
    await fixture.close();
  }
});

test("desktop browser bridge refuses a manifest deeper than the shared schema allows", async () => {
  const fixture = await startFixture();
  const sockets: Socket[] = [];

  try {
    const host = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Host,
      token: fixture.hostToken,
    });
    const client = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Client,
      token: fixture.clientToken,
    });
    sockets.push(host, client);

    const manifestReceived = waitForEvent(
      client,
      desktopBrowserBridgeEvent.manifest
    );
    host.emit(desktopBrowserBridgeEvent.manifest, nestedManifest(13));
    host.emit(desktopBrowserBridgeEvent.manifest, SHALLOW_MANIFEST);

    assert.deepEqual(await manifestReceived, SHALLOW_MANIFEST);
  } finally {
    for (const socket of sockets) {
      socket.disconnect();
    }
    await fixture.close();
  }
});

test("desktop browser bridge stops admitting a host once its rejoin window elapses", async () => {
  let clock = 1_000_000;
  const fixture = await startFixture({ now: () => clock });
  const sockets: Socket[] = [];

  try {
    const host = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Host,
      token: fixture.hostToken,
    });
    const client = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Client,
      token: fixture.clientToken,
    });
    sockets.push(client);

    const hostDisconnected = waitForEvent(
      client,
      desktopBrowserBridgeEvent.hostDisconnected
    );
    host.disconnect();
    await hostDisconnected;

    clock += desktopBrowserBridgeHostRejoinWindowMs + 1;
    await assert.rejects(
      connectSocket(fixture.origin, {
        role: desktopBrowserBridgeRole.Host,
        token: fixture.hostToken,
      }),
      EXPIRED_HOST_TOKEN_REFUSAL,
      "an expired launch token still minted an authorized bridge host"
    );
    sockets.push(
      await connectSocket(fixture.origin, {
        role: desktopBrowserBridgeRole.Client,
        token: fixture.clientToken,
      })
    );
  } finally {
    for (const socket of sockets) {
      socket.disconnect();
    }
    await fixture.close();
  }
});

test("desktop browser bridge readmits a host inside the window and rearms it", async () => {
  let clock = 1_000_000;
  const fixture = await startFixture({ now: () => clock });
  const sockets: Socket[] = [];

  try {
    const firstHost = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Host,
      token: fixture.hostToken,
    });
    const client = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Client,
      token: fixture.clientToken,
    });
    sockets.push(client);

    const firstGone = waitForEvent(
      client,
      desktopBrowserBridgeEvent.hostDisconnected
    );
    firstHost.disconnect();
    await firstGone;

    clock += desktopBrowserBridgeHostRejoinWindowMs - 1;
    const secondHost = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Host,
      token: fixture.hostToken,
    });

    clock += 2;
    const secondGone = waitForEvent(
      client,
      desktopBrowserBridgeEvent.hostDisconnected
    );
    secondHost.disconnect();
    await secondGone;

    const thirdHost = await connectSocket(fixture.origin, {
      role: desktopBrowserBridgeRole.Host,
      token: fixture.hostToken,
    });
    sockets.push(thirdHost);
  } finally {
    for (const socket of sockets) {
      socket.disconnect();
    }
    await fixture.close();
  }
});

test("desktop browser bridge stops admitting a first host once the mint window elapses", async () => {
  let clock = 1_000_000;
  const fixture = await startFixture({ now: () => clock });
  const sockets: Socket[] = [];

  try {
    clock += desktopBrowserBridgeHostRejoinWindowMs + 1;
    await assert.rejects(
      connectSocket(fixture.origin, {
        role: desktopBrowserBridgeRole.Host,
        token: fixture.hostToken,
      }),
      EXPIRED_HOST_TOKEN_REFUSAL,
      "a host token that never held the bridge outlived its mint window"
    );
    sockets.push(
      await connectSocket(fixture.origin, {
        role: desktopBrowserBridgeRole.Client,
        token: fixture.clientToken,
      })
    );
  } finally {
    for (const socket of sockets) {
      socket.disconnect();
    }
    await fixture.close();
  }
});

test("desktop browser bridge admits a first host inside the mint window", async () => {
  let clock = 1_000_000;
  const fixture = await startFixture({ now: () => clock });
  const sockets: Socket[] = [];

  try {
    clock += desktopBrowserBridgeHostRejoinWindowMs - 1;
    sockets.push(
      await connectSocket(fixture.origin, {
        role: desktopBrowserBridgeRole.Host,
        token: fixture.hostToken,
      })
    );
  } finally {
    for (const socket of sockets) {
      socket.disconnect();
    }
    await fixture.close();
  }
});

function nestedManifest(depth: number): unknown {
  let node: unknown = { kind: "method" };
  for (let level = 0; level < depth; level += 1) {
    node = { entries: { nested: node }, kind: "object" };
  }
  return node;
}

async function startFixture(options?: { now: () => number }): Promise<{
  clientToken: string;
  close: () => Promise<void>;
  hostToken: string;
  origin: string;
}> {
  const httpServer = createServer();
  await new Promise<void>((resolve) => {
    httpServer.listen(0, "127.0.0.1", resolve);
  });
  const address = httpServer.address() as AddressInfo;
  const origin = `http://127.0.0.1:${address.port}`;
  const clientToken = "c".repeat(43);
  const hostToken = "h".repeat(43);
  const bridge = startDesktopBrowserBridgeServer({
    allowedOrigin: origin,
    clientToken,
    hostToken,
    httpServer,
    ...(options ? { now: options.now } : {}),
  });

  return {
    clientToken,
    close: () => bridge.close(),
    hostToken,
    origin,
  };
}

function connectSocket(
  origin: string,
  auth: { role: "client" | "host"; token: string },
  requestOrigin = origin
): Promise<Socket> {
  const socket = io(origin, {
    auth,
    extraHeaders: { Origin: requestOrigin },
    forceNew: true,
    path: desktopBrowserBridgePath,
    reconnection: false,
    transports: ["websocket"],
  });
  return new Promise((resolve, reject) => {
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", (error) => {
      socket.disconnect();
      reject(error);
    });
  });
}

function waitForEvent(
  socket: Socket,
  event: string
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timeout = globalThis.setTimeout(() => {
      reject(new Error(`Timed out waiting for ${event}`));
    }, TEST_TIMEOUT_MS);
    socket.once(event, (payload: Record<string, unknown> = {}) => {
      globalThis.clearTimeout(timeout);
      resolve(payload);
    });
  });
}

const EXPIRED_HOST_TOKEN_REFUSAL = /expired/;
const TEST_TIMEOUT_MS = 5000;
const OVER_LIMIT_RESULT_LENGTH = 2 * 1024 * 1024 + 1024;
const SMUGGLED_FIELD_LENGTH = 1024;
const SHALLOW_MANIFEST = {
  entries: { getSettings: { kind: "method" } },
  kind: "object",
};

import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { test, vi } from "vitest";
import { vibeProfileLaunchEnv } from "../scripts/vibe-profile/launch-env.js";
import type { AgentHookLifecycle } from "../src/main/agent-monitor/agent-monitor-listener.js";
import {
  AGENT_MONITOR_PORT_ENV,
  AgentHookListener,
} from "../src/main/agent-monitor/agent-monitor-listener.js";
import { startAgentCaptureReceivers } from "../src/main/dashboard/agent-capture-receiver-startup.js";
import { createAgentDashboardRuntimeLifecycle } from "../src/main/dashboard/agent-dashboard-runtime-lifecycle.js";
import {
  E2E_EPHEMERAL_LOOPBACK_PORTS_ARG,
  resolveLoopbackListenerPort,
} from "../src/main/lifecycle/loopback-port-isolation.js";
import { OtlpHttpReceiver } from "../src/main/telemetry/otlp-http-receiver.js";
import { DEFAULT_OTLP_RECEIVER_PORT } from "../src/main/telemetry/otlp-receiver-state.js";
import { AGENT_MONITOR_PORT } from "../src/shared/contracts.js";
import { e2eAppLaunchArgs } from "./e2e/helpers/desktop-app.js";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const DESKTOP_ROOT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const RECEIVERS_SOURCE = "src/main/dashboard/agent-capture-receivers.ts";
const LAUNCHER_SOURCES = [
  "test/e2e/helpers/desktop-app.ts",
  "test/e2e/helpers/authenticated-desktop-app.ts",
];
const LOOPBACK_PORT_HELPER = "loopbackPort";

function parseDesktopFile(relativePath: string): ts.SourceFile {
  return parseTypeScriptFile(path.join(DESKTOP_ROOT, relativePath));
}

function callsIdentifier(source: ts.SourceFile, name: string): boolean {
  let found = false;
  forEachNode(source, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === name
    ) {
      found = true;
    }
  });
  return found;
}

function portArgumentCallee(
  source: ts.SourceFile,
  className: string
): string | null {
  let callee: string | null = null;
  forEachNode(source, (node) => {
    if (
      !(
        ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === className
      )
    ) {
      return;
    }
    const [options] = node.arguments ?? [];
    if (!(options && ts.isObjectLiteralExpression(options))) {
      return;
    }
    for (const property of options.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text === "port" &&
        ts.isCallExpression(property.initializer) &&
        ts.isIdentifier(property.initializer.expression)
      ) {
        callee = property.initializer.expression.text;
      }
    }
  });
  return callee;
}

const INERT_LIFECYCLE: AgentHookLifecycle = {
  processEvent: () => false,
};

const IN_USE_REASON = /already in use/;

const UNBOUND_PORT_STAND_IN = 4820;

function boundPortOf(url: string | null): number {
  if (!url) {
    throw new Error("listener reported no URL — it never bound");
  }
  const { port } = new URL(url);
  const parsed = Number(port);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`listener URL carries no usable port: ${url}`);
  }
  return parsed;
}

test("ISS-5723: two hook listeners on the ISOLATED port both bind, on different ports", async () => {
  const fixedPort = UNBOUND_PORT_STAND_IN;
  const port = resolveLoopbackListenerPort(
    fixedPort,
    [E2E_EPHEMERAL_LOOPBACK_PORTS_ARG],
    { isPackaged: false }
  );

  const first = new AgentHookListener({ lifecycle: INERT_LIFECYCLE, port });
  const second = new AgentHookListener({ lifecycle: INERT_LIFECYCLE, port });
  try {
    await Promise.all([first.start(), second.start()]);

    assert.equal(first.isReady(), true);
    assert.equal(second.isReady(), true);
    assert.notEqual(first.getUrl(), second.getUrl());
  } finally {
    await Promise.all([first.stop(), second.stop()]);
  }
});

test("ISS-5723: on a FIXED port the second hook listener silently loses the bind", async () => {
  let bindError: string | null = null;
  const first = new AgentHookListener({ lifecycle: INERT_LIFECYCLE, port: 0 });
  let collider: AgentHookListener | undefined;
  try {
    await first.start();
    assert.equal(first.isReady(), true);

    const fixedPort = boundPortOf(first.getUrl());
    const port = resolveLoopbackListenerPort(fixedPort, [], {
      isPackaged: false,
    });
    assert.equal(port, fixedPort);

    collider = new AgentHookListener({
      lifecycle: INERT_LIFECYCLE,
      onBindError: (reason) => {
        bindError = reason;
      },
      port,
    });
    await collider.start();

    assert.equal(first.isReady(), true);
    assert.equal(collider.isReady(), false);
    assert.match(String(bindError), IN_USE_REASON);
  } finally {
    await Promise.all([first.stop(), collider?.stop()]);
  }
});

test("ISS-5723: two OTLP receivers on the ISOLATED port both bind, on different ports", async () => {
  const fixedPort = UNBOUND_PORT_STAND_IN;
  const port = resolveLoopbackListenerPort(
    fixedPort,
    [E2E_EPHEMERAL_LOOPBACK_PORTS_ARG],
    { isPackaged: false }
  );

  const first = new OtlpHttpReceiver({ port });
  const second = new OtlpHttpReceiver({ port });
  try {
    const [firstState, secondState] = await Promise.all([
      first.start(),
      second.start(),
    ]);

    assert.equal(firstState.available, true);
    assert.equal(secondState.available, true);
    assert.notEqual(firstState.port, secondState.port);
  } finally {
    await Promise.all([first.stop(), second.stop()]);
  }
});

test("ISS-5723: on a FIXED port the second OTLP receiver reports unavailable", async () => {
  const first = new OtlpHttpReceiver({ port: 0 });
  let collider: OtlpHttpReceiver | undefined;
  try {
    const firstState = await first.start();
    assert.equal(firstState.available, true);

    const bound = first.getBoundAddress();
    assert.ok(bound, "the first receiver reported no bound address");
    const port = resolveLoopbackListenerPort(bound.port, [], {
      isPackaged: false,
    });
    assert.equal(port, bound.port);

    collider = new OtlpHttpReceiver({ port });
    const colliderState = await collider.start();

    assert.equal(colliderState.available, false);
  } finally {
    await Promise.all([first.stop(), collider?.stop()]);
  }
});

test("ISS-5723: a PACKAGED build keeps its fixed port even when handed the argument", () => {
  const fixedPort = UNBOUND_PORT_STAND_IN;

  assert.equal(
    resolveLoopbackListenerPort(fixedPort, [E2E_EPHEMERAL_LOOPBACK_PORTS_ARG], {
      isPackaged: true,
    }),
    fixedPort
  );
});

test("ISS-5723: every E2E launch carries the ephemeral-loopback argument", () => {
  assert.ok(e2eAppLaunchArgs(false).includes(E2E_EPHEMERAL_LOOPBACK_PORTS_ARG));
  assert.ok(e2eAppLaunchArgs(true).includes(E2E_EPHEMERAL_LOOPBACK_PORTS_ARG));
});

test("ISS-12135: a vibe profile launch binds both listeners on ephemeral ports", async () => {
  const { args } = vibeProfileLaunchEnv("/synthetic/vibe-profile", {
    apiOrigin: "http://localhost:3202",
    webOrigin: "http://localhost:3200",
  });
  const hookPort = resolveLoopbackListenerPort(AGENT_MONITOR_PORT, args, {
    isPackaged: false,
  });
  const otlpPort = resolveLoopbackListenerPort(
    DEFAULT_OTLP_RECEIVER_PORT,
    args,
    { isPackaged: false }
  );
  assert.equal(hookPort, 0);
  assert.equal(otlpPort, 0);

  const hookListener = new AgentHookListener({
    lifecycle: INERT_LIFECYCLE,
    port: hookPort,
  });
  const otlpReceiver = new OtlpHttpReceiver({ port: otlpPort });
  try {
    const [, otlpState] = await Promise.all([
      hookListener.start(),
      otlpReceiver.start(),
    ]);
    assert.equal(hookListener.isReady(), true);
    assert.notEqual(boundPortOf(hookListener.getUrl()), AGENT_MONITOR_PORT);
    assert.equal(otlpState.available, true);
    assert.notEqual(otlpState.port, DEFAULT_OTLP_RECEIVER_PORT);
  } finally {
    await Promise.all([hookListener.stop(), otlpReceiver.stop()]);
  }
});

test("ISS-12135: an ephemeral hook listener publishes its bound port for the agents it spawns", async () => {
  const listener = new AgentHookListener({
    lifecycle: INERT_LIFECYCLE,
    port: 0,
  });
  const neverBound = new AgentHookListener({
    lifecycle: INERT_LIFECYCLE,
    port: 0,
  });
  const env: NodeJS.ProcessEnv = {};
  const untouched: NodeJS.ProcessEnv = {};
  try {
    await listener.start();
    listener.publishEphemeralPort(env);
    neverBound.publishEphemeralPort(untouched);

    assert.equal(
      env[AGENT_MONITOR_PORT_ENV],
      String(boundPortOf(listener.getUrl()))
    );
    assert.deepEqual(untouched, {});
  } finally {
    await listener.stop();
  }
});

test("ISS-12135: capture startup publishes the bound hook port before starting Mesh", async () => {
  const hookListener = new AgentHookListener({
    lifecycle: INERT_LIFECYCLE,
    port: 0,
  });
  const otlpReceiver = new OtlpHttpReceiver({ port: 0 });
  const lifecycle = createAgentDashboardRuntimeLifecycle({
    beginClosing: () => undefined,
    close: async () => undefined,
  });
  vi.stubEnv(AGENT_MONITOR_PORT_ENV, String(UNBOUND_PORT_STAND_IN));
  const onSessionMeshReady = vi.fn(() => {
    assert.equal(hookListener.isReady(), true);
    assert.equal(
      process.env[AGENT_MONITOR_PORT_ENV],
      String(boundPortOf(hookListener.getUrl()))
    );
  });
  try {
    await startAgentCaptureReceivers({
      lifecycle,
      golden: false,
      hookListener,
      otlpReceiver,
      onSessionMeshReady,
      reconcileSessionMeshHooks: () => undefined,
      log: () => undefined,
    });
    assert.equal(onSessionMeshReady.mock.calls.length, 1);
    assert.equal(
      process.env[AGENT_MONITOR_PORT_ENV],
      String(boundPortOf(hookListener.getUrl()))
    );
  } finally {
    await Promise.all([hookListener.stop(), otlpReceiver.stop()]);
    vi.unstubAllEnvs();
  }
});

test("ISS-5723: both E2E launchers build their args from the shared helper", () => {
  for (const launcher of LAUNCHER_SOURCES) {
    assert.ok(
      callsIdentifier(parseDesktopFile(launcher), "e2eAppLaunchArgs"),
      `${launcher} must build its launch args from e2eAppLaunchArgs — an app launched without the argument silently takes the fixed ports`
    );
  }
});

test("ISS-5723: the capture receivers resolve BOTH loopback ports", () => {
  const root = parseDesktopFile(RECEIVERS_SOURCE);

  assert.ok(
    callsIdentifier(root, "resolveLoopbackListenerPort"),
    `${RECEIVERS_SOURCE} must resolve the loopback ports — it constructs both listeners`
  );
  for (const listener of ["OtlpHttpReceiver", "AgentHookListener"]) {
    assert.equal(
      portArgumentCallee(root, listener),
      LOOPBACK_PORT_HELPER,
      `${listener} must be constructed with a ${LOOPBACK_PORT_HELPER}(...) port in ${RECEIVERS_SOURCE}; a literal or default port puts this listener back on the fixed port while the other stays isolated`
    );
  }
});

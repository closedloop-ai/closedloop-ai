import assert from "node:assert/strict";
import { beforeAll, test, vi } from "vitest";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import type { DbHostAgentDatabase } from "../src/main/database/sqlite.js";
import type { DbGuardedChannel } from "../src/shared/db-host-shutdown-contract.js";
import { createIpcRegistrar } from "./helpers/ipc-registrar.js";

vi.mock("electron", async () => {
  const stub = await import("./helpers/electron-module-stub.js");
  return { ...stub, default: stub.default };
});

vi.mock("node:module", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:module")>();
  const stub = await import("./helpers/electron-module-stub.js");
  return {
    ...actual,
    createRequire: (from: string | URL) => {
      const required = actual.createRequire(from);
      return new Proxy(required, {
        apply: (_target, _thisArg, args: unknown[]) =>
          args[0] === "electron"
            ? stub
            : Reflect.apply(required, undefined, args as [string]),
      });
    },
  };
});

const GUARDED_CHANNEL_PREFIXES = [
  "desktop:db:",
  "desktop:shared-agent-sessions:",
  "desktop:shared-branches:",
] as const satisfies readonly DbGuardedChannel[];

const MAIN_WORLD_KEY = "desktopApi";

const SETUP_TIMEOUT_MS = 300_000;

let preloadChannels: ReadonlySet<string>;
let handlerChannels: ReadonlySet<string>;
let bridgesThatThrew: readonly string[];
let bridgesThatRejectedUnnamed: readonly string[];
let shadowedChannels: readonly string[];

beforeAll(async () => {
  const stub = await import("./helpers/electron-module-stub.js");
  stub.resetElectronModuleStub();

  await import("../src/main/preload-design-system.js");
  const derivation = await callEveryFunction(
    stub.exposedMainWorldApi(MAIN_WORLD_KEY),
    () => stub.rendererInvokeChannels().length
  );
  bridgesThatThrew = derivation.threw;
  bridgesThatRejectedUnnamed = derivation.rejectedBeforeNamingAChannel;
  preloadChannels = new Set(
    stub.rendererInvokeChannels().filter(isGuardedChannel)
  );

  const registration = await import(
    "../src/main/dashboard/agent-dashboard-db-ipc-registration.js"
  );
  registration.registerDesignSystemDbIpcHandlers(
    () => Promise.resolve({} as DbHostAgentDatabase),
    runtimeOptionsDouble(),
    () => Promise.resolve(undefined),
    () => {}
  );
  handlerChannels = new Set(stub.registeredInvokeChannels());
  shadowedChannels = stub.duplicateRegisteredChannels();
}, SETUP_TIMEOUT_MS);

test("ISS-6712: no db-host channel is registered twice", () => {
  assert.deepEqual(
    [...shadowedChannels],
    [],
    `these channels were registered more than once, so only the last handler survives and the earlier one is unreachable: ${shadowedChannels.join(", ")}.`
  );
});

test("ISS-6712: both channel sets were actually derived", () => {
  for (const prefix of GUARDED_CHANNEL_PREFIXES) {
    assert.ok(
      [...preloadChannels].some((channel) => channel.startsWith(prefix)),
      `no preload bridge invoked a "${prefix}*" channel — the exposed-api walk did not reach this family, so a comparison over it proves nothing`
    );
    assert.ok(
      [...handlerChannels].some((channel) => channel.startsWith(prefix)),
      `no handler registered a "${prefix}*" channel — the registration pass did not reach this family, so a comparison over it proves nothing`
    );
  }
});

test("ISS-6712: no exposed bridge threw before it could name its channel", () => {
  assert.deepEqual(
    [...bridgesThatThrew],
    [],
    `these exposed bridges threw when called with no arguments, so no channel was recorded for them and they are silently absent from the preload set: ${bridgesThatThrew.join(", ")}. Give the walk an argument shape it can call, or the parity comparison below says nothing about these channels.`
  );
});

test("ISS-6712: no exposed bridge rejected before it could name its channel", () => {
  assert.deepEqual(
    [...bridgesThatRejectedUnnamed],
    [],
    `these exposed bridges returned a promise that REJECTED without ever reaching ipcRenderer.invoke, so no channel was recorded for them and they are silently absent from the preload set: ${bridgesThatRejectedUnnamed.join(", ")}. An async bridge that destructures or validates its argument does this when called with no arguments. Give the walk an argument shape it can call, or the parity comparison below says nothing about these channels.`
  );
});

test("ISS-6712: every db-host handler is in a family this suite scopes", () => {
  const unscoped = [...handlerChannels].filter(
    (channel) => !isGuardedChannel(channel)
  );
  assert.deepEqual(
    unscoped,
    [],
    `registerDesignSystemDbIpcHandlers registered channels outside every prefix in GUARDED_CHANNEL_PREFIXES: ${unscoped.join(", ")}. Add the family's prefix there (and to DbGuardedChannel) so the preload side is compared over it too.`
  );
});

test("ISS-6712: the scoped prefixes cover every declared db-host channel", async () => {
  const contract = await import(
    "../src/main/dashboard/agent-dashboard-ipc-contract.js"
  );
  const agentSessions = await import(
    "../src/shared/shared-agent-sessions-contract.js"
  );
  const branches = await import("../src/shared/shared-branches-contract.js");
  const declared: string[] = [
    ...contract.DESIGN_SYSTEM_DB_IPC_CHANNELS,
    ...agentSessions.SHARED_AGENT_SESSIONS_IPC_CHANNEL_LIST,
    ...branches.SHARED_BRANCHES_IPC_CHANNEL_LIST,
  ];
  assert.ok(
    declared.length > 0,
    "the production db-host channel lists are empty — nothing below is being checked"
  );
  const outside = declared.filter((channel) => !isGuardedChannel(channel));
  assert.deepEqual(
    outside,
    [],
    `these channels are declared by the production db-host lists but match no prefix in GUARDED_CHANNEL_PREFIXES: ${outside.join(", ")}. Add the family's prefix there (and to DbGuardedChannel), or this suite silently stops comparing it on BOTH sides.`
  );
});

test("ISS-6712: no preload channel is missing its main-process handler", () => {
  const orphans = [...preloadChannels]
    .filter((channel) => !handlerChannels.has(channel))
    .sort();
  assert.deepEqual(
    orphans,
    [],
    `the preload exposes these db-host channels with no ipcMain handler: ${orphans.join(", ")}. A renderer that calls one rejects with "No handler registered for ..." the first time the surface is opened.`
  );
});

test("ISS-6712: the disabled-mode responder covers exactly the live handler set", async () => {
  const contract = await import(
    "../src/main/dashboard/agent-dashboard-ipc-contract.js"
  );
  const harness = createIpcRegistrar();
  contract.installDisabledAgentDashboardDbIpcHandlers(harness.registrar);

  assert.deepEqual(
    harness.channels().sort(),
    [...handlerChannels].sort(),
    "the disabled-mode responder and the live registrar must cover the same db-host channels — a channel in one and not the other either loses its neutral disabled response or holds a disabled responder for a channel that no longer exists"
  );
});

test("ISS-6712: no main-process handler is missing its preload channel", () => {
  const orphans = [...handlerChannels]
    .filter((channel) => !preloadChannels.has(channel))
    .sort();
  assert.deepEqual(
    orphans,
    [],
    `these db-host channels have an ipcMain handler no preload bridge reaches: ${orphans.join(", ")}. Either bridge them or unregister them — an unroutable handler holds a live IPC channel that no security review covers.`
  );
});

function isGuardedChannel(channel: string): boolean {
  return GUARDED_CHANNEL_PREFIXES.some((prefix) => channel.startsWith(prefix));
}

async function callEveryFunction(
  api: Record<string, unknown>,
  namedChannelCount: () => number
): Promise<BridgeDerivationFailures> {
  const seen = new WeakSet<object>();
  const threw: string[] = [];
  const rejectedBeforeNamingAChannel: string[] = [];
  const walk = async (
    node: Record<string, unknown>,
    path: string
  ): Promise<void> => {
    if (seen.has(node)) {
      return;
    }
    seen.add(node);
    for (const [key, value] of Object.entries(node)) {
      const here = path ? `${path}.${key}` : key;
      if (typeof value === "function") {
        const outcome = await callOneBridge(
          value as (...args: unknown[]) => unknown,
          namedChannelCount
        );
        if (outcome === "threw") {
          threw.push(here);
        }
        if (outcome === "rejected-before-naming-a-channel") {
          rejectedBeforeNamingAChannel.push(here);
        }
        continue;
      }
      if (value !== null && typeof value === "object") {
        await walk(value as Record<string, unknown>, here);
      }
    }
  };
  await walk(api, "");
  return {
    threw: threw.sort(),
    rejectedBeforeNamingAChannel: rejectedBeforeNamingAChannel.sort(),
  };
}

async function callOneBridge(
  bridge: (...args: unknown[]) => unknown,
  namedChannelCount: () => number
): Promise<BridgeOutcome> {
  const before = namedChannelCount();
  let result: unknown;
  try {
    result = bridge();
  } catch {
    return "threw";
  }
  if (!(result instanceof Promise)) {
    return "ok";
  }
  const rejected = await result.then(
    () => false,
    () => true
  );
  if (rejected && namedChannelCount() === before) {
    return "rejected-before-naming-a-channel";
  }
  return "ok";
}

function runtimeOptionsDouble(): AgentDashboardDesignSystemRuntimeOptions {
  return new Proxy(
    {},
    {
      get: () => () => undefined,
    }
  ) as AgentDashboardDesignSystemRuntimeOptions;
}

type BridgeOutcome = "ok" | "threw" | "rejected-before-naming-a-channel";

type BridgeDerivationFailures = {
  threw: readonly string[];
  rejectedBeforeNamingAChannel: readonly string[];
};

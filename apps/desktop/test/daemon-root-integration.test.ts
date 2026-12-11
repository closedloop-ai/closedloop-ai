import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  SESSION_MESH_HANDLER_FILENAME,
  SESSION_MESH_RUNTIME_MARKER,
} from "@repo/api/src/types/session-mesh-local";
import { afterAll, beforeAll, describe, test } from "vitest";
import { z } from "zod";
import {
  type DaemonAuthContext,
  type DaemonSafeStorage,
  openDaemonAuthContext,
} from "../src/daemon/daemon-auth-context.js";
import { sendDaemonControlRequest } from "../src/daemon/daemon-control-client.js";
import {
  DaemonControlCommand,
  DaemonControlError,
  type DaemonControlRequest,
  type DaemonStatus,
  resolveDaemonControlSocketPath,
} from "../src/daemon/daemon-control-protocol.js";
import {
  type DaemonRoot,
  type DaemonRootOptions,
  DaemonStartOutcome,
  startDaemonRoot,
} from "../src/daemon/daemon-root.js";
import { DaemonSignInState } from "../src/daemon/daemon-sign-in-status.js";
import { DAEMON_STORE_KEY_ITEM } from "../src/daemon/keychain/keychain-backend.js";
import { KeychainSafeStorage } from "../src/daemon/keychain/keychain-safe-storage.js";
import {
  AGENT_MONITOR_PORT_ENV,
  SESSION_MESH_HOOK_EVENT_PATH,
} from "../src/main/agent-monitor/agent-monitor-listener.js";
import { inProcessAgentSessionPayloadPreparer } from "../src/main/agent-sync/agent-session-payload-preparation.js";
import { InstanceLockHolderKind } from "../src/main/lifecycle/cross-process-instance-lock.js";
import { E2E_EPHEMERAL_LOOPBACK_PORTS_ARG } from "../src/main/lifecycle/loopback-port-isolation.js";
import { makeSessionMeshClaudeHookEntry } from "../src/main/session-mesh/session-mesh-hook-installer-core.js";
import {
  type MemoryKeychain,
  memoryKeychain,
} from "./helpers/daemon-auth-harness.js";
import {
  CLOUD_PATHS,
  type StubAccount,
  type StubCloud,
  startStubCloud,
} from "./helpers/daemon-cloud-stub.js";
import { forkSourceWorker } from "./helpers/node-utility-process-test-fork.js";

const BOOT_TIMEOUT_MS = 240_000;
const DELIVERY_TIMEOUT_MS = 90_000;
const POLL_MS = 100;
const RESTORE_RETRY_MS = 200;
const AGENT_DB_FILENAME = "agent-dashboard.sqlite";
const OWNER_ONLY_SOCKET_MODE = "600";
const STALE_MESH_HANDLER = path.join(
  "/stale-install",
  "session-mesh",
  SESSION_MESH_HANDLER_FILENAME
);
const USER_OWNED_HOOK_COMMAND = "echo user-owned";

const ACCOUNT_A: StubAccount = {
  refreshToken: "refresh-a",
  userId: "user-a",
  organizationId: "org-a",
};
const ACCOUNT_B: StubAccount = {
  refreshToken: "refresh-b",
  userId: "user-b",
  organizationId: "org-b",
};
const ACCOUNT_C: StubAccount = {
  refreshToken: "refresh-c",
  userId: "user-c",
  organizationId: "org-c",
};
const SESSION_DELIVERED = "33333333-cccc-4ccc-8ccc-333333333333";
const SESSION_A = "11111111-aaaa-4aaa-8aaa-111111111111";
const SESSION_B = "22222222-bbbb-4bbb-8bbb-222222222222";
const SESSION_WAITING = "44444444-dddd-4ddd-8ddd-444444444444";
const SESSION_NEXT_ACCOUNT = "55555555-eeee-4eee-8eee-555555555555";
const SESSION_AFTER_RESUME = "66666666-ffff-4fff-8fff-666666666666";

const OWNER_GATED_ROUTES = [
  CLOUD_PATHS.sessions,
  CLOUD_PATHS.invocations,
  CLOUD_PATHS.transcriptPlan,
];

const HOME_ENV_KEYS = [
  "HOME",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_HOME",
  "CODEX_HOME",
  "CURSOR_HOME",
  "COPILOT_HOME",
  "GROK_HOME",
  "OPENCODE_DATA_DIR",
  "OPENCODE_CONFIG_DIR",
  "OPENCODE_CONFIG",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "APPDATA",
  AGENT_MONITOR_PORT_ENV,
] as const;

const ROOT = mkdtempSync(path.join(tmpdir(), "cld-"));
const savedEnv = new Map<string, string | undefined>();
const savedArgv = [...process.argv];
let cloud: StubCloud;

beforeAll(async () => {
  for (const key of HOME_ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    Reflect.deleteProperty(process.env, key);
  }
  process.argv.push(E2E_EPHEMERAL_LOOPBACK_PORTS_ARG);
  cloud = await startStubCloud([ACCOUNT_A, ACCOUNT_B, ACCOUNT_C]);
});

afterAll(async () => {
  await cloud.stop();
  process.argv.splice(0, process.argv.length, ...savedArgv);
  for (const [key, value] of savedEnv) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }
  rmSync(ROOT, { recursive: true, force: true });
});

describe("daemon composition root (ISS-13457)", () => {
  test(
    "nothing parses before consent, then every lane delivers under the session",
    async () => {
      const world = openWorld("delivers");
      signIn(world, ACCOUNT_A);
      writeClaudeTranscript(SESSION_DELIVERED, "first");
      const root = await boot(world);
      try {
        await root.captureSettled;
        await waitFor("the first registration", () =>
          cloud.to(CLOUD_PATHS.register).some(fromAccount(ACCOUNT_A))
        );

        const held = await control(world, {
          command: DaemonControlCommand.Status,
        });
        assert.equal(held.capture.state, "ready");
        assert.equal(held.signIn.state, DaemonSignInState.SignedIn);
        assert.equal(held.consent.sessionAnalysisAgreed, false);
        assert.equal(held.capture.collecting, false);
        assert.equal(held.capture.sourcesTotal, 0);
        assert.equal(await sessionRowCount(world), 0);
        assert.equal(cloud.to(CLOUD_PATHS.sessions).length, 0);

        assert.deepEqual(
          cloud
            .to(CLOUD_PATHS.register)
            .map((request) => supportedOperationsOf(request.body)),
          cloud.to(CLOUD_PATHS.register).map(() => [])
        );

        await control(world, {
          command: DaemonControlCommand.RecordConsent,
          level: DataSyncLevel.Full,
        });
        await waitFor("the session to reach the cloud", () =>
          carries(CLOUD_PATHS.sessions, SESSION_DELIVERED)
        );
        assert.equal(await sessionRowCount(world), 1);
        await seedClaudeTelemetrySignal(world, SESSION_DELIVERED);

        for (const route of [
          CLOUD_PATHS.components,
          CLOUD_PATHS.invocations,
          CLOUD_PATHS.claudeTelemetry,
          CLOUD_PATHS.transcriptPlan,
          CLOUD_PATHS.transcriptUpload,
          CLOUD_PATHS.transcriptComplete,
        ]) {
          await waitFor(
            `delivery to ${route}`,
            () => cloud.to(route).length > 0
          );
        }

        const delivered = cloud.to(CLOUD_PATHS.sessions);
        assert.ok(
          delivered.every(
            (request) =>
              request.bearer === cloud.accessTokenFor(ACCOUNT_A) &&
              request.query.get("computeTargetId") ===
                cloud.targetIdFor(ACCOUNT_A)
          )
        );
        assert.ok(delivered.some((r) => r.contentEncoding === "gzip"));
        assert.ok(cloud.to(CLOUD_PATHS.featureFlags).length > 0);

        const running = await control(world, {
          command: DaemonControlCommand.Status,
        });
        assert.equal(running.cloud.state, "online");
        assert.equal(
          running.cloud.computeTargetId,
          cloud.targetIdFor(ACCOUNT_A)
        );
        assert.ok(running.lanes.length > 0);
        assert.equal(
          modeOf(resolveDaemonControlSocketPath(world.dataDir)),
          OWNER_ONLY_SOCKET_MODE
        );
      } finally {
        await root.stop();
      }
    },
    BOOT_TIMEOUT_MS
  );

  test(
    "pause disconnects the cloud and holds collection until resume",
    async () => {
      const world = openWorld("pause");
      signIn(world, ACCOUNT_A);
      writeClaudeTranscript(SESSION_DELIVERED, "first");
      const root = await boot(world);
      try {
        await root.captureSettled;
        await control(world, {
          command: DaemonControlCommand.RecordConsent,
          level: DataSyncLevel.Full,
        });
        await waitFor("the first session", () =>
          carries(CLOUD_PATHS.sessions, SESSION_DELIVERED)
        );

        const paused = await control(world, {
          command: DaemonControlCommand.Pause,
        });
        assert.equal(paused.cloud.enabled, false);
        assert.equal(paused.capture.collecting, false);
        assert.equal(paused.capture.importPaused, true);

        writeClaudeTranscript(SESSION_AFTER_RESUME, "second");
        const resumed = await control(world, {
          command: DaemonControlCommand.Resume,
        });
        assert.equal(resumed.cloud.enabled, true);
        assert.equal(resumed.capture.collecting, true);
        await waitFor("the session written while paused", () =>
          carries(CLOUD_PATHS.sessions, SESSION_AFTER_RESUME)
        );
      } finally {
        await root.stop();
      }
    },
    BOOT_TIMEOUT_MS
  );

  test(
    "a restart clears a pause, while a sign-out's cloud-off waits for sign-in",
    async () => {
      const world = openWorld("restart");
      signIn(world, ACCOUNT_A);
      let root = await boot(world);
      try {
        await root.captureSettled;
        await control(world, {
          command: DaemonControlCommand.RecordConsent,
          level: DataSyncLevel.Full,
        });
        await control(world, { command: DaemonControlCommand.Pause });
        await root.stop();

        root = await boot(world);
        await root.captureSettled;
        const afterPause = await control(world, {
          command: DaemonControlCommand.Status,
        });
        assert.equal(afterPause.cloud.enabled, true);
        assert.equal(afterPause.capture.importPaused, false);
        await waitFor(
          "collection after the restart",
          () => root.getStatus().capture.collecting
        );

        await control(world, { command: DaemonControlCommand.Pause });
        await control(world, { command: DaemonControlCommand.Shutdown });
        await root.stopped;

        root = await boot(world);
        await root.captureSettled;
        const afterSignOut = await control(world, {
          command: DaemonControlCommand.Status,
        });
        assert.equal(afterSignOut.cloud.enabled, false);
        const signedIn = await control(world, {
          command: DaemonControlCommand.ReloadSession,
        });
        assert.equal(signedIn.cloud.enabled, true);
      } finally {
        await root.stop();
      }
    },
    BOOT_TIMEOUT_MS
  );

  test(
    "after an account change no session of the last account leaves under the next",
    async () => {
      const world = openWorld("switch");
      signIn(world, ACCOUNT_A);
      writeClaudeTranscript(SESSION_A, "first");
      const root = await boot(world);
      try {
        await root.captureSettled;
        await control(world, {
          command: DaemonControlCommand.RecordConsent,
          level: DataSyncLevel.Full,
        });
        await waitFor("account A's session", () =>
          carries(CLOUD_PATHS.sessions, SESSION_A)
        );

        assert.deepEqual(await sessionOwners(world), {
          [SESSION_A]: ACCOUNT_A.userId,
        });

        signOutOnDisk(world);
        await control(world, { command: DaemonControlCommand.ReloadSession });
        const signedOut = await control(world, {
          command: DaemonControlCommand.Status,
        });
        assert.equal(signedOut.signIn.state, DaemonSignInState.SignedOut);
        assert.equal(signedOut.cloud.computeTargetId, null);

        signIn(world, ACCOUNT_B);
        writeClaudeTranscript(SESSION_B, "second");
        const accountBegan = cloud.requests.length;
        await control(world, { command: DaemonControlCommand.ReloadSession });
        await waitFor("account B's registration", () =>
          cloud.requests
            .slice(accountBegan)
            .some(
              (r) =>
                r.path === CLOUD_PATHS.register && fromAccount(ACCOUNT_B)(r)
            )
        );

        const beforeConsent = await control(world, {
          command: DaemonControlCommand.Status,
        });
        assert.equal(beforeConsent.consent.syncConsentRecorded, false);
        assert.equal(
          cloud.to(CLOUD_PATHS.sessions).filter(fromAccount(ACCOUNT_B)).length,
          0
        );

        await control(world, {
          command: DaemonControlCommand.RecordConsent,
          level: DataSyncLevel.Full,
        });
        await waitFor("account B's session", () =>
          carries(CLOUD_PATHS.sessions, SESSION_B)
        );
        await seedClaudeTelemetrySignal(world, SESSION_A);
        await seedClaudeTelemetrySignal(world, SESSION_B);
        for (const route of OWNER_GATED_ROUTES) {
          await waitFor(`account B's delivery to ${route}`, () =>
            carries(route, SESSION_B)
          );
        }
        const targetB = cloud.targetIdFor(ACCOUNT_B);
        await waitFor("account B's telemetry", () =>
          cloud.telemetryStored.has(`${targetB}/${SESSION_B}`)
        );

        assert.deepEqual(await sessionOwners(world), {
          [SESSION_A]: ACCOUNT_A.userId,
          [SESSION_B]: ACCOUNT_B.userId,
        });
        assert.equal(
          cloud.telemetryStored.has(`${targetB}/${SESSION_A}`),
          false
        );
        for (const route of OWNER_GATED_ROUTES) {
          const underB = cloud.to(route).filter(fromAccount(ACCOUNT_B));
          assert.ok(underB.length > 0, route);
          assert.equal(
            underB.some((request) =>
              JSON.stringify(request.body).includes(SESSION_A)
            ),
            false,
            route
          );
        }
        assert.ok(
          cloud
            .to(CLOUD_PATHS.sessions)
            .filter(fromAccount(ACCOUNT_B))
            .every(
              (request) =>
                request.query.get("computeTargetId") ===
                cloud.targetIdFor(ACCOUNT_B)
            )
        );
      } finally {
        await root.stop();
      }
    },
    BOOT_TIMEOUT_MS
  );

  test(
    "a keychain locked at boot is retried, and consent is refused without an org",
    async () => {
      const world = openWorld("locked");
      signIn(world, ACCOUNT_C);
      world.keychain.refuse = true;
      const root = await boot(world);
      try {
        await waitFor("the unreadable status", () => {
          const status = root.getStatus();
          return (
            status.signIn.state === DaemonSignInState.CredentialsUnreadable
          );
        });
        const refused = await sendDaemonControlRequest(world.dataDir, {
          command: DaemonControlCommand.RecordConsent,
          level: DataSyncLevel.Full,
        });
        assert.deepEqual(refused, {
          ok: false,
          error: DaemonControlError.NotSignedIn,
        });
        assert.equal(root.getStatus().consent.sessionAnalysisAgreed, false);

        assert.equal(
          cloud.to(CLOUD_PATHS.register).filter(fromAccount(ACCOUNT_C)).length,
          0
        );

        world.keychain.refuse = false;
        await waitFor("the retried restore", () =>
          cloud.to(CLOUD_PATHS.register).some(fromAccount(ACCOUNT_C))
        );
        assert.equal(root.getStatus().signIn.state, DaemonSignInState.SignedIn);
      } finally {
        await root.stop();
      }
    },
    BOOT_TIMEOUT_MS
  );

  test(
    "a transcript the last account never imported waits for that account",
    async () => {
      const world = openWorld("waits");
      signIn(world, ACCOUNT_A);
      const root = await boot(world);
      try {
        await root.captureSettled;
        await waitFor("account A's registration", () =>
          cloud.to(CLOUD_PATHS.register).some(fromAccount(ACCOUNT_A))
        );
        writeClaudeTranscript(SESSION_WAITING, "waiting");

        signOutOnDisk(world);
        await control(world, { command: DaemonControlCommand.ReloadSession });
        signIn(world, ACCOUNT_B);
        writeClaudeTranscript(SESSION_NEXT_ACCOUNT, "second");
        await control(world, { command: DaemonControlCommand.ReloadSession });
        await control(world, {
          command: DaemonControlCommand.RecordConsent,
          level: DataSyncLevel.Full,
        });
        await waitFor("account B's own session", () =>
          carries(CLOUD_PATHS.sessions, SESSION_NEXT_ACCOUNT)
        );
        await waitFor("account B's transcript", () =>
          carries(CLOUD_PATHS.transcriptPlan, SESSION_NEXT_ACCOUNT)
        );

        assert.deepEqual(await sessionOwners(world), {
          [SESSION_NEXT_ACCOUNT]: ACCOUNT_B.userId,
        });
        for (const route of [
          CLOUD_PATHS.sessions,
          CLOUD_PATHS.transcriptPlan,
        ]) {
          assert.equal(carries(route, SESSION_WAITING), false, route);
        }

        signOutOnDisk(world);
        await control(world, { command: DaemonControlCommand.ReloadSession });
        signIn(world, ACCOUNT_A);
        await control(world, { command: DaemonControlCommand.ReloadSession });
        await waitFor("account A's waiting session to import", async () =>
          Boolean((await sessionOwners(world))[SESSION_WAITING])
        );

        assert.deepEqual(await sessionOwners(world), {
          [SESSION_NEXT_ACCOUNT]: ACCOUNT_B.userId,
          [SESSION_WAITING]: ACCOUNT_A.userId,
        });
        assert.equal(
          cloud
            .to(CLOUD_PATHS.sessions)
            .filter(fromAccount(ACCOUNT_B))
            .some((request) =>
              JSON.stringify(request.body).includes(SESSION_WAITING)
            ),
          false
        );
      } finally {
        await root.stop();
      }
    },
    BOOT_TIMEOUT_MS
  );

  test(
    "boot re-reconciles stale Mesh hooks, and a hook event reaches the daemon's Mesh controller (ISS-14073)",
    async () => {
      const world = openWorld("mesh");
      signIn(world, ACCOUNT_A);
      Reflect.deleteProperty(process.env, AGENT_MONITOR_PORT_ENV);
      const savedClaudeConfigDir = process.env.CLAUDE_CONFIG_DIR;
      const claudeSettings = writeStaleMeshHooks();
      const root = await boot(world, {
        sessionMeshHooks: {
          hooksDir: path.resolve(
            import.meta.dirname,
            "..",
            "resources",
            "hooks"
          ),
          execPath: process.execPath,
          detectHarnessSupport: () =>
            Promise.resolve({ claude: true, codex: true, claudeWake: true }),
        },
      });
      try {
        await root.captureSettled;
        await control(world, {
          command: DaemonControlCommand.RecordConsent,
          level: DataSyncLevel.Full,
        });
        const meshDir = path.join(world.dataDir, "session-mesh");
        const marker = path.join(meshDir, SESSION_MESH_RUNTIME_MARKER);
        await waitFor("the Mesh runtime marker", () =>
          existsSync(marker)
            ? readFileSync(marker, "utf8").startsWith(`${process.pid}\n`)
            : false
        );
        const port = process.env[AGENT_MONITOR_PORT_ENV];
        assert.ok(port, "the hook listener published its port");
        const token = readFileSync(path.join(meshDir, "local-token"), "utf8");

        assert.deepEqual(await postMeshHook(port, token.trim()), { ok: true });
        assert.deepEqual(await postMeshHook(port, "not-the-token"), {
          ok: false,
        });

        const handler = path.join(meshDir, SESSION_MESH_HANDLER_FILENAME);
        const logic = `${path.dirname(claudeSettings)}/hooks/closedloop-session-mesh-hook.sh`;
        await waitFor(
          "boot to re-point the stale hooks",
          () =>
            existsSync(logic) && readFileSync(logic, "utf8").includes(handler)
        );
        const settings = readFileSync(claudeSettings, "utf8");
        assert.equal(settings.includes(STALE_MESH_HANDLER), false);
        assert.ok(settings.includes(USER_OWNED_HOOK_COMMAND));
      } finally {
        await root.stop();
        if (savedClaudeConfigDir === undefined) {
          Reflect.deleteProperty(process.env, "CLAUDE_CONFIG_DIR");
        } else {
          process.env.CLAUDE_CONFIG_DIR = savedClaudeConfigDir;
        }
      }
    },
    BOOT_TIMEOUT_MS
  );

  test("a live holder of the lock stops the root before it opens anything", async () => {
    const dataDir = path.join(ROOT, "never-opened");
    const lockPath = path.join(ROOT, "held.lock");
    writeFileSync(
      lockPath,
      JSON.stringify({
        pid: process.ppid,
        kind: InstanceLockHolderKind.Desktop,
        startedAt: new Date().toISOString(),
        version: "0.0.0",
      })
    );
    const result = await startDaemonRoot({
      dataDir,
      lockPath,
      safeStorage: refusingSafeStorage(),
    });
    assert.equal(result.outcome, DaemonStartOutcome.Held);
    assert.equal(existsSync(dataDir), false);
  });
});

type World = {
  dataDir: string;
  lockPath: string;
  keychain: MemoryKeychain;
  auth: DaemonAuthContext;
};

function openWorld(name: string): World {
  const dataDir = path.join(ROOT, name);
  mkdirSync(dataDir, { recursive: true });
  process.env.HOME = path.join(ROOT, `${name}-home`);
  const keychain = memoryKeychain();
  const auth = openDaemonAuthContext({
    dataDir,
    safeStorage: new KeychainSafeStorage(keychain, DAEMON_STORE_KEY_ITEM),
  });
  auth.stores.settingsStore.setApiOrigin(cloud.origin);
  return {
    dataDir,
    lockPath: path.join(ROOT, `${name}.lock`),
    keychain,
    auth,
  };
}

function signIn(world: World, account: StubAccount): void {
  const { gatewayId } = world.auth.identity.resolveDeviceDescriptor();
  world.auth.sessionStore.setSession({
    refreshToken: account.refreshToken,
    refreshTokenExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    userId: account.userId,
    organizationId: account.organizationId,
    gatewayId,
  });
}

function signOutOnDisk(world: World): void {
  world.auth.sessionStore.clear();
}

async function boot(
  world: World,
  extra: Pick<DaemonRootOptions, "sessionMeshHooks"> = {}
): Promise<DaemonRoot> {
  const result = await startDaemonRoot({
    ...extra,
    dataDir: world.dataDir,
    lockPath: world.lockPath,
    safeStorage: new KeychainSafeStorage(world.keychain, DAEMON_STORE_KEY_ITEM),
    isPackaged: false,
    forkUtilityProcess: (modulePath, args, options) =>
      forkSourceWorker(modulePath, args, options),
    preparePayloads: inProcessAgentSessionPayloadPreparer,
    sessionRestoreRetryMs: RESTORE_RETRY_MS,
  });
  if (result.outcome !== DaemonStartOutcome.Started) {
    throw new Error("the lock was held");
  }
  return result.root;
}

async function control(
  world: World,
  request: DaemonControlRequest
): Promise<DaemonStatus> {
  const reply = await sendDaemonControlRequest(world.dataDir, request);
  if (!reply.ok) {
    throw new Error(`${request.command} failed: ${reply.error}`);
  }
  return reply.status;
}

function fromAccount(account: StubAccount) {
  return (request: { bearer: string | null }) =>
    request.bearer === cloud.accessTokenFor(account);
}

function carries(route: string, sessionId: string): boolean {
  return cloud
    .to(route)
    .some((request) => JSON.stringify(request.body).includes(sessionId));
}

function writeStaleMeshHooks(): string {
  const claudeDir = path.join(ROOT, "mesh-claude");
  mkdirSync(claudeDir, { recursive: true });
  process.env.CLAUDE_CONFIG_DIR = claudeDir;
  const file = path.join(claudeDir, "settings.json");
  writeFileSync(
    file,
    JSON.stringify({
      hooks: {
        SessionStart: [
          makeSessionMeshClaudeHookEntry(
            process.execPath,
            STALE_MESH_HANDLER,
            "SessionStart"
          ),
          { hooks: [{ type: "command", command: USER_OWNED_HOOK_COMMAND }] },
        ],
      },
    })
  );
  return file;
}

async function postMeshHook(port: string, token: string): Promise<unknown> {
  const response = await fetch(
    `http://127.0.0.1:${port}${SESSION_MESH_HOOK_EVENT_PATH}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-session-mesh-token": token,
      },
      body: JSON.stringify({
        harness: "claude",
        hook_type: "SessionStart",
        data: {},
      }),
    }
  );
  return response.json();
}

async function waitFor(
  what: string,
  predicate: () => boolean | Promise<boolean>
): Promise<void> {
  const deadline = Date.now() + DELIVERY_TIMEOUT_MS;
  while (!(await predicate())) {
    if (Date.now() > deadline) {
      throw new Error(
        `Timed out waiting for ${what}. Paths seen: ${[
          ...new Set(cloud.requests.map((r) => `${r.path}`)),
        ].join(", ")}`
      );
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

function supportedOperationsOf(body: unknown): unknown {
  return z.object({ supportedOperations: z.unknown().optional() }).parse(body)
    .supportedOperations;
}

function modeOf(file: string): string {
  return statSync(file).mode.toString(8).slice(-3);
}

function refusingSafeStorage(): DaemonSafeStorage {
  const refuse = (): never => {
    throw new Error("safe storage was reached");
  };
  return {
    isEncryptionAvailable: refuse,
    encryptString: refuse,
    decryptString: refuse,
    destroyKey: refuse,
    forgetKey: refuse,
  };
}

async function sessionOwners(
  world: World
): Promise<Record<string, string | null>> {
  const client = createClient({
    url: `file:${path.join(world.dataDir, AGENT_DB_FILENAME)}`,
  });
  try {
    const { rows } = await client.execute("SELECT id, user_id FROM sessions");
    return Object.fromEntries(
      rows.map((row) => [String(row.id), row.user_id as string | null])
    );
  } finally {
    client.close();
  }
}

async function sessionRowCount(world: World): Promise<number> {
  const client = createClient({
    url: `file:${path.join(world.dataDir, AGENT_DB_FILENAME)}`,
  });
  try {
    const result = await client.execute("SELECT COUNT(*) AS n FROM sessions");
    return Number(result.rows[0]?.n);
  } finally {
    client.close();
  }
}

async function seedClaudeTelemetrySignal(
  world: World,
  sessionId: string
): Promise<void> {
  const client = createClient({
    url: `file:${path.join(world.dataDir, AGENT_DB_FILENAME)}`,
  });
  try {
    await client.execute("PRAGMA busy_timeout=30000");
    await client.execute({
      sql: `INSERT INTO claude_code_cost_event
              (id, session_id, model, cost_usd, observed_at, data_revision)
            VALUES (?, ?, 'claude-sonnet-4-5', 1.25, ?, 1)`,
      args: [`cost-${sessionId}`, sessionId, new Date().toISOString()],
    });
  } finally {
    client.close();
  }
}

function writeClaudeTranscript(sessionId: string, text: string): void {
  const startedAtMs = Date.now();
  const secondsIn = (seconds: number) =>
    new Date(startedAtMs + seconds * 1000).toISOString();
  const home = process.env.HOME ?? "";
  const projectDir = path.join(home, ".claude", "projects", "-repo");
  mkdirSync(projectDir, { recursive: true });
  const toolId = `toolu_${sessionId.slice(0, 8)}`;
  writeFileSync(
    path.join(projectDir, `${sessionId}.jsonl`),
    [
      {
        type: "user",
        sessionId,
        uuid: `${sessionId}-1`,
        timestamp: secondsIn(0),
        cwd: "/repo",
        message: { role: "user", content: text },
      },
      {
        type: "assistant",
        sessionId,
        uuid: `${sessionId}-2`,
        timestamp: secondsIn(5),
        message: {
          model: "claude-opus-4-5",
          usage: { input_tokens: 3, output_tokens: 2 },
          content: [
            {
              type: "tool_use",
              id: toolId,
              name: "Skill",
              input: { skill: "commit" },
            },
          ],
        },
      },
      {
        type: "user",
        sessionId,
        uuid: `${sessionId}-3`,
        timestamp: secondsIn(6),
        message: {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: toolId, content: "done" },
          ],
        },
      },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n")
  );
}

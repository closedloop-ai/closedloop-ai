import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AgentComponentKind,
  Harness,
} from "@repo/api/src/types/agent-component";
import { ComponentScope } from "@repo/api/src/types/component-scope";
import type { BrowserWindow } from "electron";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  it,
} from "vitest";
import { createDbIpcHandlerWrappers } from "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import type {
  AgentDashboardDesignSystemRuntimeOptions,
  InvokeStoreOp,
} from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import type { DbHostAgentDatabase } from "../src/main/database/sqlite.js";
import {
  type DefinitionCollectorRoots,
  type DefinitionRootsResolution,
  deriveDefinitionApplyContext,
} from "../src/main/packs/definition-discovery.js";
import { createSingleFlightRunner } from "../src/main/packs/single-flight-runner.js";
import {
  AGENT_COMPONENT_INSTALL_INSPECT_CHANNEL,
  AGENT_COMPONENT_INSTALL_WRITE_CHANNEL,
  AgentComponentInstallFailure,
  type AgentComponentInstallInspectResult,
} from "../src/shared/agent-component-install-contract.js";
import { DesktopRendererEventChannel } from "../src/shared/desktop-renderer-event-channel.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";
import {
  registeredInvokeHandler,
  resetElectronModuleStub,
} from "./helpers/electron-module-stub.js";
import { fakeWindow, type SendCall } from "./helpers/fake-window.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const TRUSTED_SENDER = { id: "trusted-renderer" };
const UNTRUSTED_SENDER = { id: "some-other-frame" };
const RE_UNTRUSTED_SENDER = /untrusted sender/;
const CONTENT = "---\nname: reviewer\n---\nReview carefully.\n";
const HASH = createHash("sha256").update(CONTENT).digest("hex");

type Registrar = (deps: {
  withDb: ReturnType<typeof createDbIpcHandlerWrappers>["withDb"];
  invokeStoreOp: InvokeStoreOp;
  getWindow: () => BrowserWindow | null;
}) => void;

let mock: ElectronModuleMock;
let registerAgentComponentInstallIpcHandlers: Registrar;
let home: string;

beforeAll(async () => {
  mock = registerElectronModuleMock();
  const registrar = await import(
    "../src/main/agent-component-install/install-ipc.js"
  );
  registerAgentComponentInstallIpcHandlers =
    registrar.registerAgentComponentInstallIpcHandlers;
});

afterAll(() => {
  mock.deregister();
});

beforeEach(async () => {
  home = await realpath(await mkdtemp(path.join(os.tmpdir(), "cl-inst-ipc-")));
  await mkdir(path.join(home, ".claude"), { recursive: true });
});

afterEach(async () => {
  resetElectronModuleStub();
  await rm(home, { recursive: true, force: true });
});

function register(
  recorded: unknown[] = [],
  overrides: {
    database?: DbHostAgentDatabase;
    runPackScan?: () => Promise<void>;
  } = {}
) {
  const storeOps: string[] = [];
  const reads: unknown[] = [];
  const sends: SendCall[] = [];
  let rescanned: () => void = () => undefined;
  const rescan = new Promise<void>((resolve) => {
    rescanned = resolve;
  });
  const scanRoots: DefinitionCollectorRoots = {
    claudeRoots: [{ dir: path.join(home, ".claude"), harness: Harness.Claude }],
  };
  const roots: DefinitionRootsResolution = {
    scanRoots,
    context: deriveDefinitionApplyContext(scanRoots),
  };
  const invokeStoreOp: InvokeStoreOp = (name) => {
    storeOps.push(name);
    if (name === "packScanner.definitionRoots") {
      return Promise.resolve(roots);
    }
    if (name === "packScanner.run" && overrides.runPackScan) {
      return overrides.runPackScan();
    }
    return Promise.resolve(null);
  };
  const database =
    overrides.database ??
    ({
      prisma: {
        client: {
          agentComponent: {
            findMany: (args: unknown) => {
              reads.push(args);
              return Promise.resolve(recorded);
            },
          },
        },
      },
    } as unknown as DbHostAgentDatabase);
  const { withDb } = createDbIpcHandlerWrappers({
    getAgentDatabase: () => Promise.resolve(database),
    options: {
      getWindow: () => null,
      isTrustedSender: (sender) => Object.is(sender, TRUSTED_SENDER),
    } as AgentDashboardDesignSystemRuntimeOptions,
  });
  registerAgentComponentInstallIpcHandlers({
    withDb,
    invokeStoreOp,
    getWindow: () =>
      fakeWindow({
        calls: {
          push: (call: SendCall) => {
            sends.push(call);
            rescanned();
            return sends.length;
          },
        } as SendCall[],
      }),
  });
  return { storeOps, reads, sends, rescan };
}

const revision = {
  kind: AgentComponentKind.Subagent,
  componentKey: "reviewer",
  harness: Harness.Claude,
  content: CONTENT,
  hash: HASH,
};

describe("agent-component install channels", () => {
  it("inspect reads the recorded installs for the component and plans from the collector's roots", async () => {
    const { reads, storeOps } = register();

    const result = await registeredInvokeHandler(
      AGENT_COMPONENT_INSTALL_INSPECT_CHANNEL
    )({ sender: TRUSTED_SENDER }, revision);

    assert.ok(storeOps.includes("packScanner.definitionRoots"));
    assert.equal(reads.length, 2);
    assert.deepEqual((reads[1] as { where: unknown }).where, {
      componentKind: AgentComponentKind.Subagent,
      uninstalledAt: null,
      installPath: { not: null },
      OR: [{ componentKey: { in: ["reviewer"] } }, { externalId: "reviewer" }],
    });
    assert.deepEqual(result, {
      ok: true,
      targets: [
        {
          path: path.join(home, ".claude", "agents", "reviewer.md"),
          scope: ComponentScope.User,
          harness: Harness.Claude,
          projectPath: null,
          recorded: false,
          disk: "missing",
          diskHash: null,
        },
      ],
    });
  });

  it("install writes the file, then rescans and nudges the renderer", async () => {
    const target = path.join(home, ".claude", "agents", "reviewer.md");
    const { storeOps, sends, rescan } = register();

    const result = await registeredInvokeHandler(
      AGENT_COMPONENT_INSTALL_WRITE_CHANNEL
    )(
      { sender: TRUSTED_SENDER },
      { ...revision, targetPath: target, expectedDiskHash: null }
    );
    await rescan;

    assert.deepEqual(result, { ok: true, path: target });
    assert.equal(await readFile(target, "utf8"), CONTENT);
    assert.ok(storeOps.includes("packScanner.run"));
    assert.deepEqual(sends, [
      { channel: DesktopRendererEventChannel.DbChanged, args: [{}] },
    ]);
  });

  it("install refuses a path the planner did not offer", async () => {
    const { storeOps } = register();

    const result = await registeredInvokeHandler(
      AGENT_COMPONENT_INSTALL_WRITE_CHANNEL
    )(
      { sender: TRUSTED_SENDER },
      {
        ...revision,
        targetPath: path.join(home, "elsewhere.md"),
        expectedDiskHash: null,
      }
    );

    assert.deepEqual(result, {
      ok: false,
      reason: AgentComponentInstallFailure.UnknownTarget,
    });
    assert.ok(!storeOps.includes("packScanner.run"));
  });

  it("refuses an untrusted sender before anything is read or written", async () => {
    const { storeOps, reads } = register();
    for (const channel of [
      AGENT_COMPONENT_INSTALL_INSPECT_CHANNEL,
      AGENT_COMPONENT_INSTALL_WRITE_CHANNEL,
    ]) {
      await assert.rejects(
        async () =>
          await registeredInvokeHandler(channel)(
            { sender: UNTRUSTED_SENDER },
            {
              ...revision,
              targetPath: path.join(home, ".claude", "agents", "reviewer.md"),
              expectedDiskHash: null,
            }
          ),
        RE_UNTRUSTED_SENDER
      );
    }
    assert.deepEqual(storeOps, []);
    assert.deepEqual(reads, []);
    await assert.rejects(
      readFile(path.join(home, ".claude", "agents", "reviewer.md"))
    );
  });

  it("finds a recorded install whose stored key differs in case from the slug's folded key, and offers no second copy", async () => {
    const { prisma, close } = await openTestPrisma();
    try {
      const recordedFile = path.join(
        home,
        ".claude",
        "agents",
        "codeReviewer.md"
      );
      await prisma.write((client) =>
        client.agentComponent.create({
          data: {
            id: "local-code-reviewer",
            componentKind: AgentComponentKind.Subagent,
            externalId: recordedFile,
            componentKey: "codeReviewer",
            harness: Harness.Claude,
            scope: ComponentScope.User,
            installPath: recordedFile,
          },
        })
      );
      register([], {
        database: { prisma } as unknown as DbHostAgentDatabase,
      });

      const result = (await registeredInvokeHandler(
        AGENT_COMPONENT_INSTALL_INSPECT_CHANNEL
      )(
        { sender: TRUSTED_SENDER },
        { ...revision, componentKey: "codereviewer" }
      )) as AgentComponentInstallInspectResult;

      assert.ok(result.ok);
      assert.deepEqual(
        result.targets.map((t) => [t.path, t.recorded]),
        [[recordedFile, true]]
      );
    } finally {
      await close();
    }
  });

  it("nudges the renderer only after a scan that started after the write, even when a scan was already running", async () => {
    const target = path.join(home, ".claude", "agents", "reviewer.md");
    const { scans, record, started } = scanLog();
    const runner = createSingleFlightRunner({
      execute: async () => {
        const sawFile = await readFile(target, "utf8").then(
          () => true,
          () => false
        );
        await new Promise<void>((release) => {
          record({ sawFile, release });
        });
      },
    });
    const { sends, rescan } = register([], {
      runPackScan: () => runner.run(),
    });
    const active = runner.run();
    await started(1);
    assert.equal(scans.length, 1);

    const result = await registeredInvokeHandler(
      AGENT_COMPONENT_INSTALL_WRITE_CHANNEL
    )(
      { sender: TRUSTED_SENDER },
      { ...revision, targetPath: target, expectedDiskHash: null }
    );
    assert.deepEqual(result, { ok: true, path: target });

    scans[0]?.release();
    await active;
    await started(2);
    assert.equal(scans.length, 2);
    assert.deepEqual(sends, []);
    assert.equal(scans[1]?.sawFile, true);

    scans[1]?.release();
    await rescan;
    assert.deepEqual(sends, [
      { channel: DesktopRendererEventChannel.DbChanged, args: [{}] },
    ]);
  });
});

type Scan = { sawFile: boolean; release: () => void };

function scanLog() {
  const scans: Scan[] = [];
  const waiters: { count: number; resolve: () => void }[] = [];
  const record = (scan: Scan) => {
    scans.push(scan);
    for (const waiter of waiters.filter((w) => w.count <= scans.length)) {
      waiters.splice(waiters.indexOf(waiter), 1);
      waiter.resolve();
    }
  };
  const started = (count: number) =>
    scans.length >= count
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          waiters.push({ count, resolve });
        });
  return { scans, record, started };
}

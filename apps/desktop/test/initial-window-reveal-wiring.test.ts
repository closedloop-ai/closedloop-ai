import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { WebContents } from "electron";
import type { MethodDeclaration, Node } from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isCallExpression,
  isMethodDeclaration,
  isPropertyAccessExpression,
  isSpreadAssignment,
  ScriptKind,
  ScriptTarget,
} from "typescript6";
import { afterEach, describe, test } from "vitest";

import { registerRendererLifecycleIpcHandlers } from "../src/main/ipc/renderer-lifecycle-ipc.js";
import {
  InitialWindowRevealGate,
  WindowRevealReason,
  WindowShowIntent,
} from "../src/main/lifecycle/initial-window-reveal-gate.js";
import { RendererReadinessGates } from "../src/main/lifecycle/renderer-readiness-gates.js";
import {
  E2E_NO_REVEAL_ARG,
  isWindowRevealSuppressed,
  windowRevealSuppressedWebPreferences,
} from "../src/main/lifecycle/window-reveal-suppression.js";
import { RendererLifecycleIpcChannel } from "../src/shared/renderer-lifecycle-ipc-channel.js";
import { RendererReadyPhase } from "../src/shared/renderer-ready-phase.js";
import { windowRevealLaunchArgs } from "./e2e/helpers/desktop-app.js";
import { E2E_REVEAL_WINDOW_OPT_IN_ARG } from "./e2e/helpers/electron-launch-preflight.js";
import {
  findBrowserWindowOptions,
  findWebPreferences,
  parseWindowSource,
} from "./helpers/window-source-ast.js";

type IpcEvent = { sender: WebContents };
type IpcListener = (event: IpcEvent, ...args: unknown[]) => void;

const TRUSTED_SENDER = {
  isDestroyed: () => false,
  send: () => undefined,
} as unknown as WebContents;

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function silentLog(): { info: () => void; warn: () => void } {
  return { info: () => undefined, warn: () => undefined };
}

function createRevealPipeline(options: { isTrustedSender?: boolean } = {}) {
  const listeners = new Map<string, IpcListener>();
  const revealed: WindowRevealReason[] = [];
  const gates = new RendererReadinessGates(silentLog());
  const revealGate = new InitialWindowRevealGate({
    waitForReadiness: () => gates.waitForInitialWindowRevealReadiness(),
    reveal: (reason) => revealed.push(reason),
  });
  const isTrustedSender = options.isTrustedSender ?? true;

  registerRendererLifecycleIpcHandlers(
    {
      on: (channel: string, listener: IpcListener) => {
        listeners.set(channel, listener);
      },
    },
    {
      isTrustedSender: () => isTrustedSender,
      handleRendererReady: (_sender, phase) => {
        if (!isTrustedSender) {
          return;
        }
        if (phase === RendererReadyPhase.Mounted) {
          gates.notifyRendererMounted();
        }
        revealGate.requestReveal();
      },
      yieldToMainLoop: () => Promise.resolve(),
      sendToRenderer: () => true,
      isShuttingDown: () => false,
      isLocalSessionSourceReady: () => false,
      notifyInitialRendererLiveDbIdle: () =>
        gates.notifyInitialRendererLiveDbIdle(),
      notifyRendererUserInput: () => gates.notifyRendererUserInput(),
    }
  );

  return {
    revealed,
    gates,
    revealGate,
    emitRendererReady: (phase?: unknown) => {
      listeners.get(RendererLifecycleIpcChannel.RendererReady)?.(
        { sender: TRUSTED_SENDER },
        phase
      );
    },
    emitLiveDbIdle: () => {
      listeners.get(RendererLifecycleIpcChannel.RendererLiveDbIdle)?.({
        sender: TRUSTED_SENDER,
      });
    },
  };
}

describe("ISS-5346 reveal-gate production wiring", () => {
  test("the pre-mount Shell phase arms the gate but does not reveal", async () => {
    const pipeline = createRevealPipeline();

    pipeline.emitRendererReady(RendererReadyPhase.Shell);
    await flushMicrotasks();

    assert.deepEqual(pipeline.revealed, []);
  });

  test("the Mounted phase releases the reveal", async () => {
    const pipeline = createRevealPipeline();

    pipeline.emitRendererReady(RendererReadyPhase.Shell);
    await flushMicrotasks();
    assert.deepEqual(pipeline.revealed, []);

    pipeline.emitRendererReady(RendererReadyPhase.Mounted);
    await flushMicrotasks();

    assert.deepEqual(pipeline.revealed, [WindowRevealReason.AppMounted]);
  });

  test("an absent phase narrows to Shell rather than revealing", async () => {
    const pipeline = createRevealPipeline();

    pipeline.emitRendererReady(undefined);
    await flushMicrotasks();

    assert.deepEqual(pipeline.revealed, []);
  });

  test("an unknown phase string narrows to Shell rather than revealing", async () => {
    const pipeline = createRevealPipeline();

    pipeline.emitRendererReady("some-future-phase");
    await flushMicrotasks();

    assert.deepEqual(pipeline.revealed, []);
  });

  test("the downstream live-DB-idle IPC does not reveal the window", async () => {
    const pipeline = createRevealPipeline();

    pipeline.emitRendererReady(RendererReadyPhase.Shell);
    pipeline.emitLiveDbIdle();
    pipeline.gates.notifyInitialDashboardDataServed();
    await flushMicrotasks();

    assert.deepEqual(pipeline.revealed, []);
  });

  test("an untrusted sender neither mounts nor reveals", async () => {
    const pipeline = createRevealPipeline({ isTrustedSender: false });

    pipeline.emitRendererReady(RendererReadyPhase.Mounted);
    await flushMicrotasks();

    assert.deepEqual(pipeline.revealed, []);
  });

  test("the reveal is one-shot across repeated Mounted signals", async () => {
    const pipeline = createRevealPipeline();

    pipeline.emitRendererReady(RendererReadyPhase.Mounted);
    pipeline.emitRendererReady(RendererReadyPhase.Mounted);
    await pipeline.revealGate.whenRevealSettled();
    await flushMicrotasks();

    assert.deepEqual(pipeline.revealed, [WindowRevealReason.AppMounted]);
  });
});

const testDir = path.dirname(fileURLToPath(import.meta.url));
const appModulePath = path.resolve(testDir, "../src/main/app.ts");

function readActivateShowWindowArguments(): string[] {
  const sourceFile = createSourceFile(
    appModulePath,
    readFileSync(appModulePath, "utf8"),
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );

  let activate: MethodDeclaration | null = null;
  const findActivate = (node: Node): void => {
    if (
      isMethodDeclaration(node) &&
      node.name.getText(sourceFile) === "handleActivate"
    ) {
      activate = node;
      return;
    }
    forEachChild(node, findActivate);
  };
  forEachChild(sourceFile, findActivate);
  if (!activate) {
    throw new Error("DesktopApplication.handleActivate not found in app.ts");
  }

  const calls: string[][] = [];
  const findShowWindow = (node: Node): void => {
    if (
      isCallExpression(node) &&
      isPropertyAccessExpression(node.expression) &&
      node.expression.name.getText(sourceFile) === "showWindow"
    ) {
      calls.push(node.arguments.map((arg) => arg.getText(sourceFile)));
    }
    forEachChild(node, findShowWindow);
  };
  forEachChild(activate, findShowWindow);
  if (calls.length !== 1) {
    throw new Error(
      `expected exactly one showWindow call in handleActivate, found ${calls.length}`
    );
  }
  return calls[0];
}

describe("ISS-5346 handleActivate show intent", () => {
  test("handleActivate shows with the AppActivated intent", () => {
    assert.deepEqual(readActivateShowWindowArguments(), [
      "WindowShowIntent.AppActivated",
    ]);
  });

  test("the asserted intent member exists on the shipped const object", () => {
    assert.equal(WindowShowIntent.AppActivated, "app-activated");
  });
});

describe("ISS-5987 window-reveal suppression", () => {
  const UNPACKAGED = { isPackaged: false };

  test("a launch without the argument is not suppressed", () => {
    assert.equal(
      isWindowRevealSuppressed(
        ["/path/to/electron", "dist/main/index.js", "--user-data-dir=/tmp/x"],
        UNPACKAGED
      ),
      false
    );
  });

  test("the argument suppresses an unpackaged launch", () => {
    assert.equal(
      isWindowRevealSuppressed(
        ["/path/to/electron", "dist/main/index.js", E2E_NO_REVEAL_ARG],
        UNPACKAGED
      ),
      true
    );
  });

  test("a packaged build ignores the argument", () => {
    assert.equal(
      isWindowRevealSuppressed([E2E_NO_REVEAL_ARG], { isPackaged: true }),
      false
    );
  });

  test("a look-alike argument does not suppress", () => {
    assert.equal(
      isWindowRevealSuppressed(
        [`${E2E_NO_REVEAL_ARG}=false`, "--e2e-no-reveal-window"],
        UNPACKAGED
      ),
      false
    );
  });
});

describe("ISS-5987 which launches carry the suppression argument", () => {
  const originalPwDebug = process.env.PWDEBUG;

  afterEach(() => {
    if (originalPwDebug === undefined) {
      Reflect.deleteProperty(process.env, "PWDEBUG");
      return;
    }
    process.env.PWDEBUG = originalPwDebug;
  });

  test("an ordinary launch is suppressed", () => {
    Reflect.deleteProperty(process.env, "PWDEBUG");

    assert.deepEqual(windowRevealLaunchArgs(false), [E2E_NO_REVEAL_ARG]);
  });

  test("a spec whose subject is the reveal opts out", () => {
    Reflect.deleteProperty(process.env, "PWDEBUG");

    assert.deepEqual(windowRevealLaunchArgs(true), [
      E2E_REVEAL_WINDOW_OPT_IN_ARG,
    ]);
  });

  test("`playwright test --debug` reveals without editing a launch call", () => {
    process.env.PWDEBUG = "1";

    assert.deepEqual(windowRevealLaunchArgs(false), [
      E2E_REVEAL_WINDOW_OPT_IN_ARG,
    ]);
  });
});

function readWebPreferencesSpreads(): string[] {
  const sourceFile = parseWindowSource();
  const [options] = findBrowserWindowOptions(sourceFile);
  const webPreferences = options && findWebPreferences(options);
  if (!webPreferences) {
    throw new Error(
      "new BrowserWindow({ webPreferences }) not found in window.ts"
    );
  }
  return webPreferences.properties
    .filter(isSpreadAssignment)
    .map((property) => property.expression.getText(sourceFile));
}

describe("ISS-6112 off-screen launches run unthrottled", () => {
  test("a suppressed launch disables background throttling", () => {
    assert.deepEqual(windowRevealSuppressedWebPreferences(true), {
      backgroundThrottling: false,
    });
  });

  test("an ordinary launch is left on Electron's default", () => {
    assert.deepEqual(windowRevealSuppressedWebPreferences(false), {});
  });

  test("window.ts actually spreads it into the constructed webPreferences", () => {
    assert.ok(
      readWebPreferencesSpreads().includes(
        "windowRevealSuppressedWebPreferences(options.revealSuppressed)"
      ),
      `expected new BrowserWindow({ webPreferences }) to spread windowRevealSuppressedWebPreferences(options.revealSuppressed); found ${JSON.stringify(readWebPreferencesSpreads())}`
    );
  });
});

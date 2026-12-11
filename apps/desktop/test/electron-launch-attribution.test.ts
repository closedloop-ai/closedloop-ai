import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { afterAll, describe, test } from "vitest";
import {
  type ExitObservableChild,
  firstWindowOrExplainExit,
  HARNESS_LAUNCH_FAILURE_HEADLINE,
  HARNESS_LAUNCH_FAILURE_MARKER,
  launchElectronOrExplain,
  WINDOWLESS_EXIT_HEADLINE,
} from "./e2e/helpers/electron-launch-attribution.js";
import {
  countElectronLaunchCalls,
  countWrappedElectronLaunchCalls,
  electronBindings,
  electronLaunchers,
  harnessSourceFiles,
  PLAYWRIGHT_MODULE,
  RUNNER_SOURCE_EXTENSIONS,
  ELECTRON_LAUNCH_WRAPPER as WRAPPER,
} from "./helpers/electron-launch-call-scan.js";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const PLAYWRIGHT_LAUNCH_FAILURE = "Process failed to launch!";
const LAUNCHED_SENTINEL = "launched-app-handle";
const STUB_LAUNCH_OPTIONS = { args: [fileURLToPath(import.meta.url)] };

const DESKTOP_ROOT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const E2E_DIR = path.join(DESKTOP_ROOT, "test/e2e");
const SOAK_DIR = path.join(DESKTOP_ROOT, "test/soak");
const EXIT_RACE_WRAPPER = "firstWindowOrExplainExit";
const FIRST_WINDOW = "firstWindow";
const WINDOWLESS_CASE_TIMEOUT_MS = 10_000;
const REGEX_LITERAL = /^\/(.*)\/([a-z]*)$/;

describe("harness launch attribution (ISS-6875)", () => {
  test("the marker is a stable non-empty token", () => {
    assert.equal(HARNESS_LAUNCH_FAILURE_MARKER, "harness_launch_failure");
  });

  test("a failed launch is re-thrown as an attributable harness failure", async () => {
    let attempts = 0;
    const failure = await launchElectronOrExplain(STUB_LAUNCH_OPTIONS, () => {
      attempts += 1;
      return Promise.reject(new Error(PLAYWRIGHT_LAUNCH_FAILURE));
    }).then(
      () => null,
      (error: unknown) => error
    );

    assert.ok(failure instanceof Error);
    assert.equal(attempts, 1);
    assert.notEqual(failure.message, PLAYWRIGHT_LAUNCH_FAILURE);
    assert.ok(failure.message.includes(HARNESS_LAUNCH_FAILURE_MARKER));
    assert.ok(failure.message.includes(PLAYWRIGHT_LAUNCH_FAILURE));
  });

  test("the message is exactly the headline plus Playwright's own text", async () => {
    const failure = await launchElectronOrExplain(STUB_LAUNCH_OPTIONS, () =>
      Promise.reject(new Error(PLAYWRIGHT_LAUNCH_FAILURE))
    ).then(
      () => null,
      (error: unknown) => error
    );

    assert.ok(failure instanceof Error);
    assert.equal(
      failure.message,
      `${HARNESS_LAUNCH_FAILURE_HEADLINE}\n  playwright: ${PLAYWRIGHT_LAUNCH_FAILURE}`
    );
    assert.ok(
      HARNESS_LAUNCH_FAILURE_HEADLINE.startsWith(HARNESS_LAUNCH_FAILURE_MARKER)
    );
  });

  test("the original rejection survives as `cause`", async () => {
    const original = new Error(PLAYWRIGHT_LAUNCH_FAILURE);
    const failure = await launchElectronOrExplain(STUB_LAUNCH_OPTIONS, () =>
      Promise.reject(original)
    ).then(
      () => null,
      (error: unknown) => error
    );

    assert.ok(failure instanceof Error);
    assert.equal(failure.cause, original);
  });

  test("the marker records the cause as unknown rather than asserting one", async () => {
    const failure = await launchElectronOrExplain(STUB_LAUNCH_OPTIONS, () =>
      Promise.reject(new Error(PLAYWRIGHT_LAUNCH_FAILURE))
    ).then(
      () => null,
      (error: unknown) => error
    );

    assert.ok(failure instanceof Error);
    assert.ok(failure.message.includes("cause: UNKNOWN"));
  });

  test("a successful launch is returned untouched", async () => {
    let attempts = 0;
    const launched = await launchElectronOrExplain(STUB_LAUNCH_OPTIONS, () => {
      attempts += 1;
      return Promise.resolve(LAUNCHED_SENTINEL);
    });

    assert.equal(launched, LAUNCHED_SENTINEL);
    assert.equal(attempts, 1);
  });

  test("a non-Error rejection is still attributed", async () => {
    const failure = await launchElectronOrExplain(STUB_LAUNCH_OPTIONS, () =>
      Promise.reject("spawn ENOENT")
    ).then(
      () => null,
      (error: unknown) => error
    );

    assert.ok(failure instanceof Error);
    assert.ok(failure.message.includes(HARNESS_LAUNCH_FAILURE_MARKER));
    assert.ok(failure.message.includes("spawn ENOENT"));
  });
});

describe("launcher wiring (ISS-6875)", () => {
  const launchers = [
    ...electronLaunchers(E2E_DIR, DESKTOP_ROOT),
    ...electronLaunchers(SOAK_DIR, DESKTOP_ROOT),
  ];
  const cleanups: string[] = [];
  afterAll(() => {
    for (const dir of cleanups) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the derivation matches both spellings of Playwright's electron export", () => {
    assert.equal(
      countProbeLaunchCalls(
        "electron.launch({}); _electron.launch({}); notElectron.launch({});"
      ),
      2
    );
  });

  test("an ALIASED electron binding is derived from the import, not guessed", () => {
    assert.equal(
      countProbeLaunchCalls(
        `import { _electron as desktopElectron } from "${PLAYWRIGHT_MODULE}";
         desktopElectron.launch({});`
      ),
      1
    );
    assert.equal(
      countProbeLaunchCalls(
        `import * as playwright from "${PLAYWRIGHT_MODULE}";
         playwright._electron.launch({});`
      ),
      1
    );
    assert.equal(
      countProbeLaunchCalls(
        `import { expect as desktopElectron } from "${PLAYWRIGHT_MODULE}";
         desktopElectron.launch({});`
      ),
      0
    );
    assert.equal(
      countProbeLaunchCalls(
        `import { _electron as desktopElectron } from "./local-barrel";
         desktopElectron.launch({});`
      ),
      0
    );
  });

  test("the scan covers every extension the Playwright runner collects", () => {
    const testMatch = runnerTestMatch();
    for (const extension of [".ts", ".tsx"]) {
      if (testMatch.test(`some-name.spec${extension}`)) {
        assert.ok(
          RUNNER_SOURCE_EXTENSIONS.includes(extension),
          `runner collects ${extension} but the scan skips it`
        );
      }
    }
  });

  test("a `.tsx` spec with an aliased bare launch is caught, not skipped", () => {
    const fixture = mkdtempSync(path.join(tmpdir(), "iss6875-guard-"));
    cleanups.push(fixture);
    writeFileSync(
      path.join(fixture, "bare.spec.tsx"),
      `import { _electron as desktopElectron } from "${PLAYWRIGHT_MODULE}";
       export const App = () => <div />;
       export const boot = () => desktopElectron.launch({});`
    );

    const found = electronLaunchers(fixture, fixture);

    assert.deepEqual(
      found.map(({ relativePath }) => relativePath),
      ["bare.spec.tsx"]
    );
    const [{ source, bindings }] = found;
    assert.equal(countElectronLaunchCalls(source, bindings), 1);
    assert.equal(countWrappedElectronLaunchCalls(source, bindings), 0);
  });

  test("the derivation finds the launchers it is meant to guard", () => {
    const paths = launchers.map(({ relativePath }) => relativePath);
    for (const launcher of [
      "test/e2e/helpers/desktop-app.ts",
      "test/soak/soak-app.ts",
    ]) {
      assert.ok(
        paths.includes(launcher),
        `derived launcher set was ${JSON.stringify(paths)}`
      );
    }
  });

  for (const { relativePath, source, bindings } of launchers) {
    test(`${relativePath} launches through ${WRAPPER}`, () => {
      assert.equal(
        countWrappedElectronLaunchCalls(source, bindings),
        countElectronLaunchCalls(source, bindings),
        `${relativePath} has an electron.launch outside ${WRAPPER}`
      );
    });
  }
});

function countProbeLaunchCalls(sourceText: string): number {
  const probe = ts.createSourceFile(
    "probe.ts",
    sourceText,
    ts.ScriptTarget.Latest,
    false
  );
  return countElectronLaunchCalls(probe, electronBindings(probe));
}

function runnerTestMatch(): RegExp {
  const config = parseTypeScriptFile(
    path.join(DESKTOP_ROOT, "playwright.config.ts")
  );
  let literal: string | undefined;
  forEachNode(config, (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "testMatch" &&
      ts.isRegularExpressionLiteral(node.initializer)
    ) {
      literal = node.initializer.text;
    }
  });
  if (!literal) {
    throw new Error("playwright.config.ts has no testMatch regex literal");
  }
  const parsed = REGEX_LITERAL.exec(literal);
  if (!parsed) {
    throw new Error(`testMatch was not a regex literal: ${literal}`);
  }
  return new RegExp(parsed[1], parsed[2]);
}

function pendingWindow(): Promise<string> {
  return new Promise<string>(() => {});
}

function fakeChild(
  overrides: Partial<Pick<ExitObservableChild, "exitCode" | "signalCode">> = {}
): ExitObservableChild & EventEmitter {
  return Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    ...overrides,
  }) as ExitObservableChild & EventEmitter;
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return await promise.then(
    () => null,
    (error: unknown) => error
  );
}

describe("windowless exit attribution (ISS-10066)", () => {
  test("a child that exits before the window is reported with its exit code", {
    timeout: WINDOWLESS_CASE_TIMEOUT_MS,
  }, async () => {
    const child = fakeChild();
    const raced = firstWindowOrExplainExit(pendingWindow(), child);
    child.emit("exit", 1, null);

    const failure = await rejectionOf(raced);

    assert.ok(failure instanceof Error);
    assert.ok(failure.message.startsWith(WINDOWLESS_EXIT_HEADLINE));
    assert.ok(failure.message.includes("exit code 1"));
    assert.ok(failure.message.includes(HARNESS_LAUNCH_FAILURE_MARKER));
  });

  test("a child that already exited is reported without waiting for the event", {
    timeout: WINDOWLESS_CASE_TIMEOUT_MS,
  }, async () => {
    const child = fakeChild({ exitCode: 9 });

    const failure = await rejectionOf(
      firstWindowOrExplainExit(pendingWindow(), child)
    );

    assert.ok(failure instanceof Error);
    assert.ok(failure.message.includes("exit code 9"));
  });

  test("a signalled death names the signal rather than a missing code", {
    timeout: WINDOWLESS_CASE_TIMEOUT_MS,
  }, async () => {
    const child = fakeChild();
    const raced = firstWindowOrExplainExit(pendingWindow(), child);
    child.emit("exit", null, "SIGKILL");

    const failure = await rejectionOf(raced);

    assert.ok(failure instanceof Error);
    assert.ok(failure.message.includes("killed by SIGKILL"));
  });

  test("the message is exactly the headline plus one exit line", {
    timeout: WINDOWLESS_CASE_TIMEOUT_MS,
  }, async () => {
    const child = fakeChild({ signalCode: "SIGSEGV" });

    const failure = await rejectionOf(
      firstWindowOrExplainExit(pendingWindow(), child)
    );

    assert.ok(failure instanceof Error);
    assert.equal(
      failure.message,
      `${WINDOWLESS_EXIT_HEADLINE}\n  electron: killed by SIGSEGV`
    );
    assert.ok(
      WINDOWLESS_EXIT_HEADLINE.startsWith(HARNESS_LAUNCH_FAILURE_MARKER)
    );
    assert.notEqual(WINDOWLESS_EXIT_HEADLINE, HARNESS_LAUNCH_FAILURE_HEADLINE);
  });

  test("a live app that simply never opened a window keeps Playwright's own error", async () => {
    const child = fakeChild();
    const timeout = new Error(
      'electronApplication.firstWindow: Timeout 30000ms exceeded while waiting for event "window"'
    );

    const failure = await rejectionOf(
      firstWindowOrExplainExit(Promise.reject(timeout), child)
    );

    assert.equal(failure, timeout);
    assert.equal(child.listenerCount("exit"), 0);
  });

  test("a window that arrives is returned untouched and leaves no listener", async () => {
    const child = fakeChild();

    const page = await firstWindowOrExplainExit(
      Promise.resolve(LAUNCHED_SENTINEL),
      child
    );

    assert.equal(page, LAUNCHED_SENTINEL);
    assert.equal(child.listenerCount("exit"), 0);
  });

  test("no child handle degrades to the plain await, both ways", async () => {
    assert.equal(
      await firstWindowOrExplainExit(
        Promise.resolve(LAUNCHED_SENTINEL),
        undefined
      ),
      LAUNCHED_SENTINEL
    );

    const timeout = new Error("no handle, no extra fact");
    assert.equal(
      await rejectionOf(
        firstWindowOrExplainExit(Promise.reject(timeout), undefined)
      ),
      timeout
    );
  });
});

describe("windowless exit wiring (ISS-10066)", () => {
  const scanned = [
    ...harnessSourceFiles(E2E_DIR, DESKTOP_ROOT),
    ...harnessSourceFiles(SOAK_DIR, DESKTOP_ROOT),
  ].map((relativePath) => ({
    relativePath,
    source: parseTypeScriptFile(path.join(DESKTOP_ROOT, relativePath)),
  }));

  test("every `firstWindow()` in the launch harnesses is raced against the child's exit", () => {
    const unwrapped = scanned
      .filter(
        ({ source }) =>
          countFirstWindowCalls(source) > countWrappedFirstWindowCalls(source)
      )
      .map(({ relativePath }) => relativePath);

    assert.deepEqual(
      unwrapped,
      [],
      `these files call firstWindow() outside ${EXIT_RACE_WRAPPER}(...); pass the wait INLINE as its first argument`
    );
  });

  test("the scan actually found calls to guard", () => {
    const total = scanned.reduce(
      (sum, { source }) => sum + countFirstWindowCalls(source),
      0
    );

    assert.ok(total > 0, "no firstWindow() call sites were scanned");
  });

  test("each scanned root contributes call sites of its own", () => {
    for (const [label, dir] of [
      ["e2e", E2E_DIR],
      ["soak", SOAK_DIR],
    ] as const) {
      const calls = harnessSourceFiles(dir, DESKTOP_ROOT).reduce(
        (sum, relativePath) =>
          sum +
          countFirstWindowCalls(
            parseTypeScriptFile(path.join(DESKTOP_ROOT, relativePath))
          ),
        0
      );

      assert.ok(
        calls > 0,
        `no firstWindow() call sites were scanned in ${label}`
      );
    }
  });
});

function countFirstWindowCalls(root: ts.Node): number {
  let count = 0;
  forEachNode(root, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === FIRST_WINDOW
    ) {
      count += 1;
    }
  });
  return count;
}

function countWrappedFirstWindowCalls(source: ts.SourceFile): number {
  let count = 0;
  forEachNode(source, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === EXIT_RACE_WRAPPER
    ) {
      count += countFirstWindowCalls(node);
    }
  });
  return count;
}

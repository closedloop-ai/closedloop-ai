import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import {
  DESKTOP_E2E_COVERAGE_DIR_ENV,
  harnessCloseTimeoutMs,
  launchElectronOrExplain,
  UNINSTRUMENTED_LAUNCH_DIR,
} from "./e2e/helpers/electron-launch-attribution.js";
import { parseTypeScriptFile } from "./helpers/ts-ast.js";

const ATTRIBUTED = /^harness_launch_failure: /;
const IMPORT_REASON = /^import: /;
const COVERAGE_DIR_ENV = "DESKTOP_E2E_COVERAGE_DIR";
const BASE_TIMEOUT_MS = 60_000;

const state = vi.hoisted(() => ({
  loaded: 0,
  timeout: 0,
  setTimeoutCalls: 0,
}));

vi.mock("./e2e/helpers/desktop-e2e-coverage.js", async (importOriginal) => {
  state.loaded += 1;
  return await importOriginal();
});

vi.mock("@playwright/test", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@playwright/test")>();
  const info = {
    testId: "launch-test-id",
    retry: 0,
    file: "launch.spec.ts",
    titlePath: ["launch"],
    get timeout() {
      return state.timeout;
    },
    setTimeout(ms: number) {
      state.setTimeoutCalls += 1;
      state.timeout = ms;
    },
  };
  return { ...actual, test: Object.assign(actual.test, { info: () => info }) };
});

const STUB_LAUNCH_OPTIONS = { args: [fileURLToPath(import.meta.url)] };
const original = process.env[COVERAGE_DIR_ENV];
let coverageDir = "";

function fakeApp() {
  const app = {
    close: () => Promise.resolve(),
    evaluate: () => Promise.resolve(),
    on: () => app,
    windows: () => [],
  };
  return app;
}

beforeEach(() => {
  vi.resetModules();
  state.loaded = 0;
  state.timeout = BASE_TIMEOUT_MS;
  state.setTimeoutCalls = 0;
  Reflect.deleteProperty(process.env, COVERAGE_DIR_ENV);
  coverageDir = fs.mkdtempSync(`${tmpdir()}/desktop-e2e-coverage-launch-`);
});

afterEach(() => {
  if (original === undefined) {
    Reflect.deleteProperty(process.env, COVERAGE_DIR_ENV);
  } else {
    process.env[COVERAGE_DIR_ENV] = original;
  }
  fs.rmSync(coverageDir, { recursive: true, force: true });
});

describe("launchElectronOrExplain and the coverage switch", () => {
  test("off: the instrument is never loaded, and the launch, its close and the test timeout are untouched", async () => {
    assert.equal(DESKTOP_E2E_COVERAGE_DIR_ENV, COVERAGE_DIR_ENV);
    const app = fakeApp();
    const close = app.close;
    let received: unknown;
    const launched = await launchElectronOrExplain(
      STUB_LAUNCH_OPTIONS,
      (options) => {
        received = options;
        return Promise.resolve(app);
      }
    );
    assert.equal(launched, app);
    assert.equal(app.close, close);
    assert.equal((received as { env?: unknown }).env, undefined);
    assert.equal(harnessCloseTimeoutMs(app, 5000), 5000);
    assert.equal(state.setTimeoutCalls, 0);
    assert.equal(
      state.loaded,
      0,
      "the coverage module must not be imported with the switch off"
    );
    assert.deepEqual(fs.readdirSync(coverageDir), []);
  });

  test("on: the instrument is loaded, the launch carries NODE_V8_COVERAGE, close is wrapped, and the test gets the flush budget", async () => {
    process.env[COVERAGE_DIR_ENV] = coverageDir;
    const app = fakeApp();
    const close = app.close;
    let received: { env?: Record<string, string> } = {};
    const launched = await launchElectronOrExplain(
      STUB_LAUNCH_OPTIONS,
      (options) => {
        received = options;
        return Promise.resolve(app);
      }
    );
    const { DESKTOP_E2E_COVERAGE_FLUSH_BUDGET_MS } = await import(
      "./e2e/helpers/desktop-e2e-coverage.js"
    );
    assert.equal(launched, app);
    assert.equal(state.loaded, 1);
    assert.ok(received.env?.NODE_V8_COVERAGE?.startsWith(coverageDir));
    assert.notEqual(app.close, close);
    assert.equal(
      harnessCloseTimeoutMs(app, 5000),
      5000 + DESKTOP_E2E_COVERAGE_FLUSH_BUDGET_MS
    );
    assert.equal(state.setTimeoutCalls, 1);
    assert.equal(
      state.timeout,
      BASE_TIMEOUT_MS + DESKTOP_E2E_COVERAGE_FLUSH_BUDGET_MS
    );
  });

  test("on: a failed launch is attributed exactly as with the switch off", async () => {
    process.env[COVERAGE_DIR_ENV] = coverageDir;
    const failure = await launchElectronOrExplain(STUB_LAUNCH_OPTIONS, () =>
      Promise.reject(new Error("Process failed to launch!"))
    ).then(
      () => null,
      (error: unknown) => error
    );
    assert.ok(failure instanceof Error);
    assert.match(failure.message, ATTRIBUTED);
  });

  test("the attribution module imports the instrument only as a type", () => {
    const source = parseTypeScriptFile(
      fileURLToPath(
        new URL("./e2e/helpers/electron-launch-attribution.ts", import.meta.url)
      )
    );
    const instrumentImports = source.statements.filter(
      (statement): statement is ts.ImportDeclaration =>
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text.startsWith("./desktop-e2e-coverage")
    );
    assert.ok(
      instrumentImports.length > 0,
      "the type import itself is expected"
    );
    for (const declaration of instrumentImports) {
      assert.equal(
        declaration.importClause?.isTypeOnly,
        true,
        "a value import would load the instrument on every launch, switch off included"
      );
    }
  });

  test("on: an instrument that cannot be loaded launches uninstrumented and records the launch", async () => {
    process.env[COVERAGE_DIR_ENV] = coverageDir;
    vi.doMock("./e2e/helpers/desktop-e2e-coverage.js", () => {
      throw new Error("instrument unavailable");
    });
    const app = fakeApp();
    const close = app.close;
    const launched = await launchElectronOrExplain(STUB_LAUNCH_OPTIONS, () =>
      Promise.resolve(app)
    );
    assert.equal(launched, app);
    assert.equal(app.close, close);
    const dir = path.join(coverageDir, UNINSTRUMENTED_LAUNCH_DIR);
    const [record, ...rest] = fs.readdirSync(dir);
    assert.ok(record);
    assert.deepEqual(rest, []);
    const data = JSON.parse(fs.readFileSync(path.join(dir, record), "utf8"));
    assert.equal(data.kind, "uninstrumented");
    assert.equal(data.testId, "launch-test-id");
    assert.match(String(data.reason), IMPORT_REASON);
  });
});

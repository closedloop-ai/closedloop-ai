import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, test } from "vitest";
import {
  COVERAGE_LAUNCH_ENV,
  COVERAGE_MAIN_PRELOAD,
  COVERAGE_RENDERER_DIR_ENV,
  type CoverageTestIdentity,
  DESKTOP_E2E_COVERAGE_FLUSH_BUDGET_MS,
  extendTestTimeout,
  instrumentCoverageApp,
  launchGroup,
  prepareCoverageLaunch,
  specSlug,
} from "./e2e/helpers/desktop-e2e-coverage.js";
import {
  QUALIFICATION_DIR_ENV,
  QUALIFICATION_KNOBS_ENV,
} from "./e2e/helpers/desktop-e2e-coverage-qualification.js";
import {
  CHECKOUT_ROOT,
  DESKTOP_E2E_COVERAGE_INSTRUMENT_VERSION,
  type LaunchRecord,
} from "./e2e/helpers/desktop-e2e-coverage-reduce.js";

const MAIN_FAILED = /^failed: execution context destroyed/;
const TAKE_FILE = "coverage-1-2-0.json";

const IDENTITY: CoverageTestIdentity = {
  testId: "abc123-def456",
  retry: 1,
  file: path.join(
    CHECKOUT_ROOT,
    "apps/desktop/test/e2e/nested/sessions.spec.ts"
  ),
  title: "sessions > lists rows",
};
const ENTRY = { args: ["entry.js"] };
const dirs: string[] = [];
const savedEnv = {
  [QUALIFICATION_DIR_ENV]: process.env[QUALIFICATION_DIR_ENV],
  [QUALIFICATION_KNOBS_ENV]: process.env[QUALIFICATION_KNOBS_ENV],
};

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "desktop-e2e-coverage-"));
  dirs.push(dir);
  return dir;
}

class FakeApp extends EventEmitter {
  readonly order: string[] = [];
  takeFile: string | null = TAKE_FILE;
  evaluate(): Promise<unknown> {
    const step = this.order.includes("plan") ? "flush" : "plan";
    this.order.push(step);
    return Promise.resolve(
      step === "plan" ? { budgetMs: 3500 } : { mainTakeFile: this.takeFile }
    );
  }
  close(): Promise<void> {
    this.order.push("close");
    this.emit("close");
    return Promise.resolve();
  }
}

function nextImmediate(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function readRecord(launch: { outDir: string; launch: string }): LaunchRecord {
  return JSON.parse(
    gunzipSync(
      fs.readFileSync(path.join(launch.outDir, `${launch.launch}.json.gz`))
    ).toString("utf8")
  );
}

describe("prepareCoverageLaunch", () => {
  test("puts the coverage preload first in the -r list and NODE_V8_COVERAGE in the inherited env", () => {
    const dir = tempDir();
    const { options, launch } = prepareCoverageLaunch(ENTRY, dir, IDENTITY);
    assert.ok(launch);
    assert.deepEqual(options.args, [
      "-r",
      COVERAGE_MAIN_PRELOAD,
      ...ENTRY.args,
    ]);
    assert.ok(fs.statSync(COVERAGE_MAIN_PRELOAD).isFile());
    assert.equal(
      options.env?.[COVERAGE_RENDERER_DIR_ENV],
      path.join(launch.rawDir, "renderer")
    );
    assert.equal(options.env?.[COVERAGE_LAUNCH_ENV], launch.launch);
    assert.equal(path.basename(launch.rawDir), launch.launch);
    assert.equal(launch.checkoutRoot, CHECKOUT_ROOT);
    assert.deepEqual(launch.knobs, {});
    assert.equal(options.env?.PATH, process.env.PATH);
    assert.equal(
      options.env?.NODE_V8_COVERAGE,
      path.join(launch.rawDir, "main")
    );
    assert.ok(fs.statSync(path.join(launch.rawDir, "main")).isDirectory());
    assert.ok(
      launch.rawDir.startsWith(
        path.join(dir, "raw", "nested__sessions.spec.ts", "abc123-def456-r1")
      )
    );
    assert.equal(
      launch.outDir,
      path.join(dir, "tests", "nested__sessions.spec.ts", "abc123-def456-r1")
    );
  });

  test("keeps the caller's explicit env and adds only the instrument's variables", () => {
    const { options } = prepareCoverageLaunch(
      { ...ENTRY, env: { HOME: "/tmp/profile" } },
      tempDir(),
      IDENTITY
    );
    assert.deepEqual(Object.keys(options.env ?? {}).sort(), [
      COVERAGE_LAUNCH_ENV,
      COVERAGE_RENDERER_DIR_ENV,
      "HOME",
      "NODE_V8_COVERAGE",
    ]);
    assert.equal(options.env?.HOME, "/tmp/profile");
  });

  test("4.13 fault knobs never reach a launch outside the qualification directory", () => {
    const qualification = tempDir();
    process.env[QUALIFICATION_DIR_ENV] = qualification;
    process.env[QUALIFICATION_KNOBS_ENV] = JSON.stringify({
      rejectStart: true,
    });
    const production = prepareCoverageLaunch(
      {
        ...ENTRY,
        env: {
          [QUALIFICATION_KNOBS_ENV]: "{}",
          [QUALIFICATION_DIR_ENV]: qualification,
        },
      },
      tempDir(),
      IDENTITY
    );
    assert.deepEqual(production.launch?.knobs, {});
    assert.equal(production.options.env?.[QUALIFICATION_KNOBS_ENV], undefined);
    assert.equal(production.options.env?.[QUALIFICATION_DIR_ENV], undefined);
    const qualified = prepareCoverageLaunch(
      ENTRY,
      path.join(qualification, "cov"),
      IDENTITY
    );
    assert.deepEqual(qualified.launch?.knobs, { rejectStart: true });
    assert.equal(
      qualified.options.env?.[QUALIFICATION_KNOBS_ENV],
      JSON.stringify({ rejectStart: true })
    );
  });

  test("a knob value the schema refuses reaches the preload as the recorded unreadable knob, never as the raw value", () => {
    const qualification = tempDir();
    const raw = JSON.stringify({ rejectStart: "true" });
    process.env[QUALIFICATION_DIR_ENV] = qualification;
    process.env[QUALIFICATION_KNOBS_ENV] = raw;
    const { launch, options } = prepareCoverageLaunch(
      ENTRY,
      path.join(qualification, "cov"),
      IDENTITY
    );
    assert.deepEqual(launch?.knobs, { unreadable: raw });
    assert.equal(
      options.env?.[QUALIFICATION_KNOBS_ENV],
      JSON.stringify({ unreadable: raw })
    );
  });

  test("a directory that cannot be created leaves the launch options untouched", () => {
    const file = path.join(tempDir(), "not-a-directory");
    fs.writeFileSync(file, "");
    const original = { ...ENTRY };
    const { options, launch, error } = prepareCoverageLaunch(
      original,
      file,
      IDENTITY
    );
    assert.equal(launch, null);
    assert.equal(options, original);
    assert.ok(error?.startsWith("prepare: "), error);
  });

  test("a launch outside a test is grouped as unattributed", () => {
    assert.equal(launchGroup(null), "_unattributed");
    assert.equal(specSlug(path.join(tmpdir(), "x.spec.ts")), "x.spec.ts");
  });
});

describe("instrumentCoverageApp", () => {
  test("a null launch returns the application untouched", () => {
    const app = new FakeApp();
    const close = app.close;
    assert.equal(instrumentCoverageApp(app, null), app);
    assert.equal(app.close, close);
    assert.equal(app.listenerCount("close"), 0);
  });

  test("asks the preload for its budget, flushes through it before quitting, then reduces", async () => {
    const app = new FakeApp();
    const { launch } = prepareCoverageLaunch(ENTRY, tempDir(), IDENTITY);
    assert.ok(launch);
    assert.equal(instrumentCoverageApp(app, launch), app);
    await app.close();
    assert.deepEqual(app.order, ["plan", "flush", "close"]);
    await nextImmediate();
    assert.equal(
      fs.existsSync(launch.rawDir),
      false,
      "raw files are deleted once reduced"
    );
    const record = readRecord(launch);
    assert.equal(
      record.status.test && (record.status.test as CoverageTestIdentity).testId,
      IDENTITY.testId
    );
    assert.equal(
      record.status.instrument,
      DESKTOP_E2E_COVERAGE_INSTRUMENT_VERSION
    );
    assert.equal(record.status.main, "taken");
    assert.deepEqual(record.status.faultKnobs, {});
    assert.equal(record.status.documents, null);
  });

  test("a flush whose main take wrote no file reads failed, never taken", async () => {
    const app = new FakeApp();
    app.takeFile = null;
    const { launch } = prepareCoverageLaunch(ENTRY, tempDir(), IDENTITY);
    instrumentCoverageApp(app, launch);
    await app.close();
    await nextImmediate();
    assert.ok(launch);
    assert.equal(
      readRecord(launch).status.main,
      "failed: the main take wrote no file"
    );
  });

  test("an instrument failure is recorded and close still succeeds", async () => {
    const app = new FakeApp();
    app.evaluate = () =>
      Promise.reject(new Error("execution context destroyed"));
    const { launch } = prepareCoverageLaunch(ENTRY, tempDir(), IDENTITY);
    instrumentCoverageApp(app, launch);
    await app.close();
    assert.deepEqual(app.order, ["close"]);
    await nextImmediate();
    assert.ok(launch);
    assert.match(String(readRecord(launch).status.main), MAIN_FAILED);
  });

  test("an app that exits on its own is still reduced", async () => {
    const app = new FakeApp();
    const { launch } = prepareCoverageLaunch(ENTRY, tempDir(), IDENTITY);
    instrumentCoverageApp(app, launch);
    app.emit("close");
    await nextImmediate();
    assert.ok(launch);
    assert.ok(
      fs.existsSync(path.join(launch.outDir, `${launch.launch}.json.gz`))
    );
  });

  test("an app that exited on its own and is then closed by the harness leaves one record and no raw files", async () => {
    const app = new FakeApp();
    const { launch } = prepareCoverageLaunch(ENTRY, tempDir(), IDENTITY);
    assert.ok(launch);
    instrumentCoverageApp(app, launch);
    app.emit("close");
    await nextImmediate();
    await app.close();
    await nextImmediate();
    assert.equal(
      fs.existsSync(launch.rawDir),
      false,
      "save() after the reduction rewrote the raw launch"
    );
    assert.deepEqual(fs.readdirSync(launch.outDir), [
      `${launch.launch}.json.gz`,
    ]);
    assert.deepEqual(
      app.order,
      ["close"],
      "no flush is attempted on an app that already exited"
    );
  });
});

describe("extendTestTimeout", () => {
  test("adds the flush budget to a running test's timeout, once per call", () => {
    let timeout = 60_000;
    const info = {
      get timeout() {
        return timeout;
      },
      setTimeout(ms: number) {
        timeout = ms;
      },
    };
    extendTestTimeout(info);
    extendTestTimeout(info);
    assert.equal(timeout, 60_000 + 2 * DESKTOP_E2E_COVERAGE_FLUSH_BUDGET_MS);
  });

  test("leaves a test with no timeout, and code outside a test, alone", () => {
    let set = false;
    extendTestTimeout({
      timeout: 0,
      setTimeout: () => {
        set = true;
      },
    });
    assert.equal(set, false);
    extendTestTimeout(null);
    extendTestTimeout();
  });
});

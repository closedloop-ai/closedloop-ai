import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "vitest";
import {
  APP_ENTRY,
  filesUnder,
  LaunchLog,
  PRELOAD,
  readEntry,
  writeCoverageFile,
  writePreloadOutput,
} from "./desktop-e2e-coverage-ledger.test-fixtures.js";
import {
  KEEP_RAW_DIR_ENV,
  KeptFileState,
  KeptLaunchState,
} from "./e2e/helpers/desktop-e2e-coverage-keep-raw.js";
import {
  redactJson,
  redactKeptFile,
  redactString,
} from "./e2e/helpers/desktop-e2e-coverage-keep-raw-redact.js";
import { sealKeptEvidence } from "./e2e/helpers/desktop-e2e-coverage-keep-raw-seal.js";
import {
  EVENTS_FILE,
  FLUSH_FILE,
  LOG_END_FILE,
} from "./e2e/helpers/desktop-e2e-coverage-ledger-events.js";
import {
  RAW_DIR,
  reduceLaunchInto,
  TESTS_DIR,
} from "./e2e/helpers/desktop-e2e-coverage-reduce.js";

const PLANTED = "FAKE0planted0token0value0for0tests0only0x";
const PORT = 43_123;
const BRIDGE = `http://127.0.0.1:${PORT}/design-system/browser.html`;
const APP_PAGE = "app://renderer/design-system/index.html";
const DEV_SCRIPT = `http://127.0.0.1:${PORT}/@fs/home/runner/work/sa/apps/desktop/src/renderer/main.tsx`;
const CACHE_BUST = "v=1a2b3c4d";
const ROOT = path.join(tmpdir(), "checkout-under-test");
const LAUNCH = "4242-1794520000000-abcd1234";
const GROUP = ["redact.spec.ts", "t1-r0"] as const;
const RECORD = `${TESTS_DIR}/${GROUP.join("/")}/${LAUNCH}.json.gz`;
const KEPT_DIR = `${TESTS_DIR}/${GROUP.join("/")}/${LAUNCH}`;
const EVENTS = `renderer/${EVENTS_FILE}`;
const LOG_END = `renderer/${LOG_END_FILE}`;
const TAKE_ONE = "renderer/take-1.json";
const LAUNCH_JSON = "launch.json";
const dirs: string[] = [];
let savedKeepDir: string | undefined;

beforeEach(() => {
  savedKeepDir = process.env[KEEP_RAW_DIR_ENV];
  Reflect.deleteProperty(process.env, KEEP_RAW_DIR_ENV);
});

afterEach(() => {
  if (savedKeepDir === undefined) {
    Reflect.deleteProperty(process.env, KEEP_RAW_DIR_ENV);
  } else {
    process.env[KEEP_RAW_DIR_ENV] = savedKeepDir;
  }
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "coverage-keep-raw-redact-"));
  dirs.push(dir);
  return dir;
}

describe("one string", () => {
  test("query and fragment dropped on every URL kind the evidence holds", () => {
    for (const [input, expected] of [
      [`${BRIDGE}?closedloopBridgeToken=${PLANTED}`, BRIDGE],
      [`${APP_PAGE}#metrics=${PLANTED}`, APP_PAGE],
      [`${APP_PAGE}?a=1#search=${PLANTED}`, APP_PAGE],
      [`${DEV_SCRIPT}?t=1700000000000&token=${PLANTED}`, DEV_SCRIPT],
      [`${DEV_SCRIPT}#${PLANTED}`, DEV_SCRIPT],
      [
        `https://example.test/callback?code=${PLANTED}&state=x`,
        "https://example.test/callback",
      ],
      [`${BRIDGE}?`, BRIDGE],
      [`${APP_PAGE}#`, APP_PAGE],
    ]) {
      assert.equal(redactString(input), expected, input);
    }
  });

  test("userinfo dropped, host, port and path kept", () => {
    assert.equal(
      redactString(`http://user:${PLANTED}@127.0.0.1:${PORT}/x/y.js?q=1`),
      `http://127.0.0.1:${PORT}/x/y.js`
    );
    assert.equal(
      redactString(`https://${PLANTED}@example.test`),
      "https://example.test"
    );
    assert.equal(
      redactString(`blob:http://user:${PLANTED}@127.0.0.1:${PORT}/uuid`),
      `blob:http://127.0.0.1:${PORT}/uuid`
    );
  });

  test("a hex `v` of 1 to 16 characters is the one query parameter kept", () => {
    assert.equal(
      redactString(`${DEV_SCRIPT}?${CACHE_BUST}`),
      `${DEV_SCRIPT}?${CACHE_BUST}`
    );
    assert.equal(
      redactString(`${DEV_SCRIPT}?import&${CACHE_BUST}&t=1#x`),
      `${DEV_SCRIPT}?${CACHE_BUST}`
    );
    assert.equal(redactString(`${DEV_SCRIPT}?v=A`), `${DEV_SCRIPT}?v=A`);
    assert.equal(
      redactString(`${DEV_SCRIPT}?v=0123456789abcdef`),
      `${DEV_SCRIPT}?v=0123456789abcdef`
    );
    for (const value of [
      "not-hex",
      "",
      "0123456789abcdef0",
      PLANTED,
      "1a2b%20",
    ]) {
      assert.equal(redactString(`${DEV_SCRIPT}?v=${value}`), DEV_SCRIPT, value);
    }
    assert.equal(redactString(`${DEV_SCRIPT}?V=1a2b`), DEV_SCRIPT);
  });

  test("a URL inside a longer string is redacted and the rest of the string kept", () => {
    assert.equal(
      redactString(
        `page.goto: net::ERR_ABORTED at ${BRIDGE}?closedloopBridgeToken=${PLANTED} (frame 1)`
      ),
      `page.goto: net::ERR_ABORTED at ${BRIDGE} (frame 1)`
    );
    assert.equal(
      redactString(`see "${APP_ENTRY}" and "${APP_PAGE}#page=${PLANTED}" now`),
      `see "${APP_ENTRY}" and "${APP_PAGE} now`
    );
    assert.equal(
      redactString(
        `see ${APP_PAGE}#page=${PLANTED} and ${DEV_SCRIPT}?${CACHE_BUST}`
      ),
      `see ${APP_PAGE} and ${DEV_SCRIPT}?${CACHE_BUST}`
    );
  });

  test("a quote or backtick inside an in-text URL's query or fragment does not leave the rest of it behind", () => {
    assert.equal(
      redactString(
        `failed at app://renderer/i.html#/r?q='a'&tok=${PLANTED} now`
      ),
      "failed at app://renderer/i.html now"
    );
    assert.equal(
      redactString(`failed at http://127.0.0.1:1/x?q=\`a\`&tok=${PLANTED} now`),
      "failed at http://127.0.0.1:1/x now"
    );
    assert.equal(
      redactString(`failed at ${BRIDGE}?q="a"<b>&tok=${PLANTED}\tnext`),
      `failed at ${BRIDGE}\tnext`
    );
  });

  test("a string with nothing to redact is returned as it is", () => {
    for (const value of [
      "",
      "Another debugger is already attached",
      "what? #1, not a URL",
      "u-1-100-4",
      "node:internal/x",
      "app://renderer",
      APP_ENTRY,
      PRELOAD,
      `${DEV_SCRIPT}?${CACHE_BUST}`,
      "mailto:someone@example.test",
      "Electron Isolated Context",
    ]) {
      assert.equal(redactString(value), value, value);
    }
  });
});

describe("one parsed value", () => {
  test("a nested, an array-held and a key URL are redacted; numbers, booleans and null kept", () => {
    const { value, changed } = redactJson({
      ev: "script",
      seq: 3,
      ok: true,
      none: null,
      result: [
        { scriptId: "1", url: `${BRIDGE}?closedloopBridgeToken=${PLANTED}` },
        [`${APP_PAGE}#${PLANTED}`, 7],
      ],
      deep: { deeper: { url: `${DEV_SCRIPT}?${CACHE_BUST}&token=${PLANTED}` } },
      byUrl: { [`${APP_PAGE}?key=${PLANTED}`]: 1 },
    });
    assert.equal(changed, true);
    assert.deepEqual(value, {
      ev: "script",
      seq: 3,
      ok: true,
      none: null,
      result: [{ scriptId: "1", url: BRIDGE }, [APP_PAGE, 7]],
      deep: { deeper: { url: `${DEV_SCRIPT}?${CACHE_BUST}` } },
      byUrl: { [APP_PAGE]: 1 },
    });
  });

  test("nothing to redact: unchanged and reported unchanged", () => {
    const input = { url: APP_ENTRY, list: [PRELOAD, 1, null], ev: "created" };
    const { value, changed } = redactJson(input);
    assert.equal(changed, false);
    assert.deepEqual(value, input);
  });

  test("a `__proto__` key stays data", () => {
    const { value } = redactJson(
      JSON.parse(`{"__proto__":{"url":"${APP_PAGE}#${PLANTED}"}}`)
    );
    assert.equal(Object.getPrototypeOf(value), Object.prototype);
    assert.equal(JSON.stringify(value), `{"__proto__":{"url":"${APP_PAGE}"}}`);
  });
});

describe("one kept file", () => {
  test("a log with nothing to redact keeps its bytes, blank lines and all", () => {
    const source = Buffer.from(
      `{"ev":"script","url":"${APP_ENTRY}"}\n\n{"ev":"x","n":1.50}\n`
    );
    const { bytes, droppedLines } = redactKeptFile(source, true);
    assert.equal(bytes, source);
    assert.equal(droppedLines, 0);
  });

  test("a log line with a URL to redact is rewritten; every other line keeps its bytes", () => {
    const kept = `{"ev":"x", "n":1.50, "url":"${APP_ENTRY}"}`;
    const source = Buffer.from(
      `${kept}\n{"ev":"start_nav","url":"${BRIDGE}?closedloopBridgeToken=${PLANTED}"}\n`
    );
    const { bytes, droppedLines } = redactKeptFile(source, true);
    assert.equal(droppedLines, 0);
    assert.equal(
      bytes?.toString("utf8"),
      `${kept}\n{"ev":"start_nav","url":"${BRIDGE}"}\n`
    );
  });

  test("an escaped URL is found: the redaction reads the parsed string, not the raw text", () => {
    const escaped = `${BRIDGE}?closedloopBridgeToken=${PLANTED}`.replace(
      "?",
      String.raw`\u003f`
    );
    const { bytes } = redactKeptFile(
      Buffer.from(`{"url":"${escaped}"}\n`),
      true
    );
    assert.equal(bytes?.toString("utf8"), `{"url":"${BRIDGE}"}\n`);
  });

  test("a log line that does not parse is dropped and counted, never written", () => {
    const source = Buffer.from(
      `{"ev":"a"}\n{"ev":"b","url":"${BRIDGE}?closedloopBridgeToken=${PLANTED}\n{"ev":"c"}\n{"ev":"d","url":"${APP_PAGE}#${PLANTED}`
    );
    const { bytes, droppedLines } = redactKeptFile(source, true);
    assert.equal(droppedLines, 2);
    assert.equal(bytes?.toString("utf8"), `{"ev":"a"}\n{"ev":"c"}`);
  });

  test("a document keeps its bytes when there is nothing to redact, is rewritten when there is, and is not written when it does not parse", () => {
    const plain = Buffer.from(`{ "url": "${APP_ENTRY}", "n": 1.50 }\n`);
    assert.equal(redactKeptFile(plain, false).bytes, plain);
    const withToken = Buffer.from(
      `{"result":[{"url":"${BRIDGE}?closedloopBridgeToken=${PLANTED}"}]}\n`
    );
    assert.equal(
      redactKeptFile(withToken, false).bytes?.toString("utf8"),
      `{"result":[{"url":"${BRIDGE}"}]}\n`
    );
    for (const text of ["unsealed", `{"url":"${BRIDGE}?t=${PLANTED}"`, ""]) {
      assert.deepEqual(redactKeptFile(Buffer.from(text), false), {
        bytes: null,
        droppedLines: 0,
      });
    }
  });
});

function plant(file: string, extra: Record<string, unknown>): void {
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...doc, ...extra }));
}

function plantedLaunch(coverageDir: string): string {
  const launchDir = path.join(coverageDir, RAW_DIR, ...GROUP, LAUNCH);
  const log = new LaunchLog()
    .window(1)
    .nav(1, 100, `${BRIDGE}?closedloopBridgeToken=${PLANTED}`)
    .inPage(1, 100, `${APP_PAGE}#search=${PLANTED}`)
    .document(1, 100, 4)
    .acked(1, 100)
    .script(1, 100, "10", PRELOAD, 5)
    .script(1, 100, "11", `${DEV_SCRIPT}?${CACHE_BUST}&token=${PLANTED}`, 6)
    .flushBegin()
    .take(1, 100, [
      ["10", PRELOAD],
      ["11", `${DEV_SCRIPT}?${CACHE_BUST}&token=${PLANTED}`],
    ])
    .flushDone();
  writePreloadOutput(launchDir, log);
  const inText = `failed at http://user:${PLANTED}@127.0.0.1:${PORT}/x?t=${PLANTED}#${PLANTED}`;
  fs.writeFileSync(
    path.join(launchDir, LAUNCH_JSON),
    JSON.stringify({
      launch: LAUNCH,
      windowsSeen: 1,
      errors: [inText],
      [`${APP_PAGE}?k=${PLANTED}`]: true,
    })
  );
  plant(path.join(launchDir, FLUSH_FILE), { note: inText });
  plant(path.join(launchDir, LOG_END), { url: `${APP_PAGE}#${PLANTED}` });
  plant(path.join(launchDir, TAKE_ONE), { nested: [{ at: inText }] });
  writeCoverageFile(launchDir, "coverage-4242-1794520000000-0.json", [
    { url: "file:///checkout/apps/desktop/dist/main/index.js" },
  ]);
  return launchDir;
}

function seal(keepDir: string) {
  const manifestFile = path.join(tempDir(), "manifest.json");
  fs.writeFileSync(
    manifestFile,
    JSON.stringify({ records: [{ path: RECORD }], unreduced: [] })
  );
  const sealed = sealKeptEvidence({ keepDir, manifestFile, env: {} });
  dirs.push(sealed.sealedDir);
  return sealed;
}

describe("through the keep and the seal", () => {
  test("a value planted in a URL in every kept file kind appears nowhere under the keep or the sealed directory", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const launchDir = plantedLaunch(coverage);
    const kinds = [EVENTS, LOG_END, TAKE_ONE, FLUSH_FILE, LAUNCH_JSON];
    for (const rel of kinds) {
      assert.ok(
        fs.readFileSync(path.join(launchDir, rel), "utf8").includes(PLANTED),
        `the fixture plants into ${rel}`
      );
    }
    reduceLaunchInto(launchDir, path.join(coverage, TESTS_DIR, ...GROUP), ROOT);
    const entry = readEntry(keepDir, KEPT_DIR);
    assert.equal(entry.state, KeptLaunchState.Kept);
    for (const rel of kinds) {
      assert.equal(entry.files[rel], KeptFileState.Copied, rel);
    }
    const kept = path.join(keepDir, KEPT_DIR);
    assert.deepEqual(filesUnder(kept), [...kinds].sort());
    assert.ok(
      fs
        .readFileSync(path.join(kept, EVENTS), "utf8")
        .includes(`${DEV_SCRIPT}?${CACHE_BUST}"`)
    );
    assert.ok(
      fs
        .readFileSync(path.join(kept, TAKE_ONE), "utf8")
        .includes(`${DEV_SCRIPT}?${CACHE_BUST}"`)
    );
    for (const rel of filesUnder(keepDir)) {
      assert.equal(
        fs.readFileSync(path.join(keepDir, rel), "utf8").includes(PLANTED),
        false,
        rel
      );
    }
    const { inventory, sealedDir } = seal(keepDir);
    assert.equal(inventory.complete, true, JSON.stringify(inventory.reconcile));
    for (const rel of filesUnder(sealedDir)) {
      assert.equal(
        fs.readFileSync(path.join(sealedDir, rel), "utf8").includes(PLANTED),
        false,
        rel
      );
    }
  });

  test("a log line that does not parse is dropped and counted in the entry; a take that does not parse is not written and reads dropped; the launch is still kept", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const launchDir = plantedLaunch(coverage);
    fs.appendFileSync(
      path.join(launchDir, EVENTS),
      `{"ev":"start_nav","url":"${BRIDGE}?closedloopBridgeToken=${PLANTED}`
    );
    fs.writeFileSync(
      path.join(launchDir, TAKE_ONE),
      `{"result":[{"url":"${BRIDGE}?closedloopBridgeToken=${PLANTED}"`
    );
    reduceLaunchInto(launchDir, path.join(coverage, TESTS_DIR, ...GROUP), ROOT);
    const entry = readEntry(keepDir, KEPT_DIR);
    assert.equal(entry.state, KeptLaunchState.Kept);
    assert.deepEqual(entry.droppedLines, { [EVENTS]: 1 });
    assert.equal(entry.files[TAKE_ONE], KeptFileState.Dropped);
    assert.equal(entry.files[EVENTS], KeptFileState.Copied);
    const kept = path.join(keepDir, KEPT_DIR);
    assert.deepEqual(
      filesUnder(kept),
      [EVENTS, FLUSH_FILE, LAUNCH_JSON, LOG_END].sort()
    );
    for (const rel of filesUnder(keepDir)) {
      assert.equal(
        fs.readFileSync(path.join(keepDir, rel), "utf8").includes(PLANTED),
        false,
        rel
      );
    }
    const { inventory } = seal(keepDir);
    assert.equal(inventory.complete, true, JSON.stringify(inventory.reconcile));
    assert.deepEqual(inventory.launches[0]?.droppedLines, { [EVENTS]: 1 });
  });
});

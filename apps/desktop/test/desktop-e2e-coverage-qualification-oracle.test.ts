import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, test } from "vitest";
import globalSetup from "./coverage-qualification/global-setup";
import {
  allFailures,
  CLOCK_SLACK_MS,
  functionCount,
  hasLiveRoot,
  isInstrumentScriptUrl,
  judgeQualificationLaunch,
  MAIN_SCRIPT,
  type OracleInput,
  pageScripts,
  placeCalls,
  witnessedFunctions,
} from "./coverage-qualification/oracle";
import {
  FIXTURE_SOURCE_DIR,
  INSTRUMENT_HELPERS_DIR,
  instrumentHelperFiles,
  listFiles,
  RECEIPT_FILE,
} from "./coverage-qualification/qualification-env";
import {
  type GitRunner,
  qualificationReceipt,
  receiptFiles,
} from "./coverage-qualification/qualification-reporter";
import {
  buildReceipt,
  cliFilters,
  compareRows,
  configFilters,
  type TestOutcome,
} from "./coverage-qualification/receipt";
import {
  EVIDENCE_ELSEWHERE,
  REQUIRED_ROWS,
} from "./coverage-qualification/required-rows";
import {
  REQUIRED_VARIANTS,
  registeredVariantIds,
} from "./coverage-qualification/required-variants";
import {
  parseWitnessLog,
  type WitnessEntry,
} from "./coverage-qualification/witness";
import { COVERAGE_MAIN_PRELOAD } from "./e2e/helpers/desktop-e2e-coverage.js";
import {
  QUALIFICATION_DIR_ENV,
  QUALIFICATION_ROOT_ENV,
} from "./e2e/helpers/desktop-e2e-coverage-qualification";
import type { LaunchRecord } from "./e2e/helpers/desktop-e2e-coverage-reduce";

const VARIANT_LITERAL = /"([WN]\d{1,2}:[a-z0-9-]+)"/g;
const MATCH_ALL = /.*/;
const GREP_N9 = /N9/;
const GREP_X = /x/;
const STARTUP_MISSED = /startupOnly reported 0, witnessed 1 before/;
const ON_DEMAND_AFTER =
  /onDemand reported 1, witnessed 0 before the take, 0 between issue and result, 1 after/;
const MAIN_SUMMED = /main: mainBoot reported 2/;
const NO_ROW = /committed but has no record row/;
const PHANTOM_ROW = /matches no commit the fixture saw/;
const UNKNOWN_LINE = /witness line 1/;

const EARLY =
  '"use strict";\nfunction startupOnly() {\n  w("startupOnly");\n}\nfunction onDemand() {\n  w("onDemand");\n}\nstartupOnly();\n';
const MAIN =
  '"use strict";\nfunction mainBoot() {\n  mw("mainBoot");\n}\nmainBoot();\n';
const EARLY_PATH = "apps/desktop/dist/renderer/early.js";
const START = EARLY.indexOf("function startupOnly");
const ON_DEMAND = EARLY.indexOf("function onDemand");
const MAIN_BOOT = MAIN.indexOf("function mainBoot");
const TIME_ORIGIN = 1_000_000;

function input(
  overrides: {
    startupOnly?: number;
    onDemand?: number;
    mainBoot?: number[];
    rows?: LaunchRecord["status"]["documents"];
  } = {}
): OracleInput {
  const record: LaunchRecord = {
    format: "sa-e2e-cov-launch-1",
    launch: "l",
    windows: [
      {
        window: 1,
        document: 0,
        pageUrl: "app://renderer/index.html",
        urlAtStart: "app://renderer/index.html",
        navigations: 0,
        scripts: [
          {
            path: EARLY_PATH,
            functions: [
              { ranges: [[0, EARLY.length, 1]], block: true },
              {
                ranges: [[START, START + 30, overrides.startupOnly ?? 1]],
                block: true,
              },
              {
                ranges: [[ON_DEMAND, ON_DEMAND + 30, overrides.onDemand ?? 0]],
                block: true,
              },
            ],
          },
        ],
      },
    ],
    processes: (overrides.mainBoot ?? [1, 0]).map((count, i) => ({
      file: `coverage-77-${i}-0.json`,
      pid: 77,
      threadId: 0,
      scripts: [
        {
          path: MAIN_SCRIPT,
          functions: [{ ranges: [[MAIN_BOOT, MAIN_BOOT + 20, count]] }],
        },
      ],
    })),
    dropped: {
      processes: 0,
      scripts: 0,
      unreadable: [],
      appScripts: 0,
      otherScripts: 0,
    },
    status: {
      windowsFailed: [],
      documents: overrides.rows ?? {
        committed: 1,
        written: 1,
        failed: 0,
        rows: [
          {
            window: 1,
            document: 0,
            url: "app://renderer/index.html",
            state: "written",
          },
        ],
      },
      processes: {
        accounted: ["main", "renderer"],
        main: {
          pid: 77,
          takeFile: "coverage-77-0-0.json",
          state: "written",
          files: 2,
        },
      },
      timings: {
        attachToAckMs: null,
        firstCommitToAckMs: null,
        takes: [
          {
            window: 1,
            issuedMs: 500,
            resultMs: 510,
            capMs: 1500,
            deadDocuments: 0,
            scripts: 1,
            functions: 3,
          },
        ],
        mainTakeMs: null,
        mainTakeToExitMs: null,
        rendererTakeToExitMs: null,
        flushMs: null,
        flushBudgetMs: null,
      },
    },
  };
  const witnesses: WitnessEntry[] = [
    {
      k: "start",
      pid: 77,
      timeOrigin: TIME_ORIGIN,
      scenario: "basic",
      nodeOptions: null,
    },
    { k: "w", src: "main", name: "mainBoot", n: 1, t: TIME_ORIGIN + 10 },
    {
      k: "commit",
      wc: 1,
      index: 0,
      url: "app://renderer/index.html",
      t: TIME_ORIGIN + 100,
    },
    {
      k: "doc",
      wc: 1,
      nonce: "a",
      top: true,
      href: "app://renderer/index.html",
      index: 0,
      t: TIME_ORIGIN + 110,
    },
    {
      k: "w",
      src: "renderer",
      wc: 1,
      nonce: "a",
      name: "startupOnly",
      n: 1,
      t: TIME_ORIGIN + 105,
      index: 0,
    },
    {
      k: "w",
      src: "renderer",
      wc: 1,
      nonce: "a",
      name: "onDemand",
      n: 1,
      t: TIME_ORIGIN + 600,
      index: 0,
    },
  ];
  return {
    record,
    witnesses,
    sources: new Map([
      [EARLY_PATH, EARLY],
      [MAIN_SCRIPT, MAIN],
    ]),
  };
}

describe("the qualification oracle", () => {
  test("finds each witnessed function by its own name and offset", () => {
    assert.deepEqual(witnessedFunctions(EARLY), [
      { name: "startupOnly", offset: START, main: false },
      { name: "onDemand", offset: ON_DEMAND, main: false },
    ]);
    assert.deepEqual(witnessedFunctions('function a() {\n  w("b");\n}'), []);
  });

  test("never counts the script's root as a function declared at offset 0", () => {
    const source =
      'function first() {\n  globalThis.w("first");\n}\nfirst();\n';
    const script = {
      path: "p",
      functions: [
        { ranges: [[0, source.length, 1]] },
        { ranges: [[0, 40, 1]] },
      ],
    };
    assert.equal(functionCount(script, 0, source.length), 1);
  });

  test("counts a function by the range starting at its offset, 0 when absent", () => {
    const script = {
      path: EARLY_PATH,
      functions: [
        { ranges: [[START, START + 5, 3]] },
        { ranges: [[START, START + 9, 2]] },
      ],
    };
    assert.equal(functionCount(script, START, EARLY.length), 5);
    assert.equal(functionCount(script, ON_DEMAND, EARLY.length), 0);
  });

  test("a live root needs offset 0, the full length, a positive count and block coverage", () => {
    assert.equal(
      hasLiveRoot(
        { path: "p", functions: [{ ranges: [[0, 10, 1]], block: true }] },
        10
      ),
      true
    );
    assert.equal(
      hasLiveRoot({ path: "p", functions: [{ ranges: [[0, 10, 1]] }] }, 10),
      false
    );
    assert.equal(
      hasLiveRoot(
        { path: "p", functions: [{ ranges: [[0, 9, 1]], block: true }] },
        10
      ),
      false
    );
    assert.equal(
      hasLiveRoot(
        { path: "p", functions: [{ ranges: [[0, 10, 0]], block: true }] },
        10
      ),
      false
    );
  });

  test("places calls before, between and after a take with the clock slack", () => {
    const calls = [
      100 - CLOCK_SLACK_MS - 1,
      100 - CLOCK_SLACK_MS,
      150,
      200 + CLOCK_SLACK_MS,
      200 + CLOCK_SLACK_MS + 1,
    ].map((t) => ({ t }));
    assert.deepEqual(placeCalls(calls, 100, 200), {
      before: 1,
      between: 3,
      after: 1,
    });
  });

  test("reads a page's relative script sources", () => {
    const sources = new Map([
      [
        "apps/desktop/dist/renderer/index.html",
        '<script src="a.js"></script><script src="app://assets/x.js"></script>',
      ],
    ]);
    assert.deepEqual(pageScripts("app://renderer/index.html?q#h", sources), [
      "apps/desktop/dist/renderer/a.js",
    ]);
    assert.deepEqual(pageScripts("about:blank", sources), []);
  });

  test("holds on a launch whose counts match its witnesses", () => {
    assert.deepEqual(allFailures(judgeQualificationLaunch(input())), []);
  });

  test("fails a call before the take that the entry misses, and a call after the result that it counts", () => {
    assert.match(
      allFailures(judgeQualificationLaunch(input({ startupOnly: 0 }))).join(
        "\n"
      ),
      STARTUP_MISSED
    );
    assert.match(
      allFailures(judgeQualificationLaunch(input({ onDemand: 1 }))).join("\n"),
      ON_DEMAND_AFTER
    );
  });

  test("fails main unless its files sum to the witnessed count", () => {
    assert.deepEqual(
      allFailures(judgeQualificationLaunch(input({ mainBoot: [0, 1] }))),
      []
    );
    assert.match(
      allFailures(judgeQualificationLaunch(input({ mainBoot: [1, 1] }))).join(
        "\n"
      ),
      MAIN_SUMMED
    );
  });

  test("fails a committed document with no row, and a row with no commit", () => {
    const dropped = input({
      rows: { committed: 0, written: 0, failed: 0, rows: [] },
    });
    assert.match(
      allFailures(judgeQualificationLaunch(dropped)).join("\n"),
      NO_ROW
    );
    const phantom = input({
      rows: {
        committed: 2,
        written: 1,
        failed: 1,
        rows: [
          {
            window: 1,
            document: 0,
            url: "app://renderer/index.html",
            state: "written",
          },
          {
            window: 1,
            document: 1,
            url: "app://renderer/other.html",
            state: "failed",
            reason: "replaced",
          },
        ],
      },
    });
    assert.match(
      allFailures(judgeQualificationLaunch(phantom)).join("\n"),
      PHANTOM_ROW
    );
  });

  test("parses the witness log and refuses an unknown line", () => {
    assert.equal(parseWitnessLog('{"k":"ready","t":1}\n\n').length, 1);
    assert.throws(() => parseWitnessLog('{"k":"mystery"}'), UNKNOWN_LINE);
  });
});

const RACE_ROWS = new Set(["W2", "W8", "W9", "W10", "W11", "N9", "N16"]);
const RACE = { registeredPassRate: 1, minimumRuns: 10 };
const rowOf = (variant: string) => variant.split(":", 1)[0] ?? variant;

function outcome(
  variant: string,
  result: TestOutcome["outcome"] = "passed"
): TestOutcome {
  const row = rowOf(variant);
  return {
    row,
    variant,
    title: variant,
    outcome: result,
    ...(RACE_ROWS.has(row)
      ? RACE
      : { registeredPassRate: null, minimumRuns: null }),
  };
}

function fullRun(): TestOutcome[] {
  return registeredVariantIds().flatMap((v) =>
    Array.from({ length: RACE_ROWS.has(rowOf(v)) ? 10 : 1 }, () => outcome(v))
  );
}

function receiptOf(
  tests: TestOutcome[],
  run: { status: string; filters: string[] } = {
    status: "passed",
    filters: [],
  },
  checkoutStatus: string[] | null = []
) {
  return buildReceipt({
    tests,
    run,
    versions: { electron: "e", playwright: "p", node: "n" },
    runner: null,
    checkoutSha: "sha",
    checkoutStatus,
    files: {},
    createdAt: "t",
  });
}

describe("the qualification receipt fails closed", () => {
  test("the required list is the 37 suite rows; W13, W15 and N17 are named with their evidence", () => {
    assert.equal(REQUIRED_ROWS.length, 37);
    assert.equal(new Set(REQUIRED_ROWS).size, 37);
    for (const id of ["W13", "W15", "N17"]) {
      assert.equal(REQUIRED_ROWS.includes(id), false, id);
    }
    const r = receiptOf(fullRun());
    assert.equal(r.passed, true);
    assert.deepEqual(Object.keys(r.elsewhere).sort(), ["N17", "W13", "W15"]);
    assert.equal(r.elsewhere.W15, EVIDENCE_ELSEWHERE.W15);
    assert.deepEqual(r.failures, []);
  });

  test("a required row that did not run makes the receipt fail", () => {
    const r = receiptOf(fullRun().filter((t) => t.row !== "N24"));
    assert.equal(r.passed, false);
    assert.equal(r.rows.N24?.result, "missing");
  });

  test("a row whose every test was skipped makes the receipt fail", () => {
    const tests = fullRun().map((t) =>
      t.row === "N13" ? { ...t, outcome: "skipped" as const } : t
    );
    const r = receiptOf(tests);
    assert.equal(r.passed, false);
    assert.equal(r.rows.N13?.variants["N13:unlisted-code"]?.result, "not_run");
  });

  test("a filtered run or a failed overall run makes the receipt fail", () => {
    assert.equal(
      receiptOf(fullRun(), { status: "passed", filters: ["file argument w01"] })
        .passed,
      false
    );
    assert.equal(
      receiptOf(fullRun(), { status: "failed", filters: [] }).passed,
      false
    );
    assert.equal(
      receiptOf(fullRun(), { status: "interrupted", filters: [] }).passed,
      false
    );
  });

  test("a checkout with an uncommitted change, or whose status cannot be read, makes the receipt fail", () => {
    const dirty = receiptOf(fullRun(), undefined, [
      " M apps/desktop/test/e2e/helpers/desktop-e2e-coverage.ts",
      "?? apps/desktop/stray.txt",
    ]);
    assert.equal(dirty.passed, false);
    assert.deepEqual(dirty.checkoutStatus, [
      " M apps/desktop/test/e2e/helpers/desktop-e2e-coverage.ts",
      "?? apps/desktop/stray.txt",
    ]);
    assert.ok(
      dirty.failures.some((f) => f.includes("2 uncommitted change(s)")),
      dirty.failures.join("; ")
    );
    const unread = receiptOf(fullRun(), undefined, null);
    assert.equal(unread.passed, false);
    assert.ok(
      unread.failures.includes("the checkout's git status could not be read")
    );
  });

  test("the reporter's receipt hashes the suite, its config and every instrument helper", () => {
    const files = receiptFiles();
    const helpers = instrumentHelperFiles();
    assert.ok(
      "apps/desktop/test/e2e/helpers/desktop-e2e-coverage-main-preload.cjs" in
        helpers
    );
    assert.ok(
      "apps/desktop/test/e2e/helpers/desktop-e2e-coverage.ts" in helpers
    );
    for (const [name, file] of Object.entries(helpers)) {
      assert.ok(path.basename(name).startsWith("desktop-e2e-coverage"), name);
      assert.equal(path.dirname(file), INSTRUMENT_HELPERS_DIR);
      assert.equal(files[name], sha256(file), name);
    }
    assert.ok(
      "apps/desktop/playwright.coverage-qualification.config.ts" in files
    );
    assert.ok(
      "apps/desktop/test/coverage-qualification/qualification-reporter.ts" in
        files
    );
    const receipt = qualificationReceipt(
      fullRun(),
      PASSED_RUN,
      gitAnswering("")
    );
    assert.deepEqual(receipt.files, files);
  });

  test("the reporter's receipt reads the checkout through git: any change, or a status git cannot give, fails it", () => {
    const clean = qualificationReceipt(fullRun(), PASSED_RUN, gitAnswering(""));
    assert.equal(clean.passed, true, clean.failures.join("; "));
    assert.equal(clean.checkoutSha, "abc123");
    assert.deepEqual(clean.checkoutStatus, []);
    const dirty = qualificationReceipt(
      fullRun(),
      PASSED_RUN,
      gitAnswering(" M apps/desktop/test/e2e/helpers/desktop-e2e-coverage.ts\n")
    );
    assert.equal(dirty.passed, false);
    assert.deepEqual(dirty.checkoutStatus, [
      " M apps/desktop/test/e2e/helpers/desktop-e2e-coverage.ts",
    ]);
    const unread = qualificationReceipt(
      fullRun(),
      PASSED_RUN,
      gitAnswering(null)
    );
    assert.equal(unread.checkoutStatus, null);
    assert.equal(unread.passed, false);
  });

  test("a race variant below its registered minimum run count fails", () => {
    const others = fullRun().filter((t) => t.row !== "N9");
    const below = receiptOf([
      ...others,
      ...Array.from({ length: 9 }, () => outcome("N9:reload-pending")),
    ]);
    assert.equal(below.rows.N9?.result, "fail");
    assert.equal(below.passed, false);
    const at = receiptOf([
      ...others,
      ...Array.from({ length: 10 }, () => outcome("N9:reload-pending")),
    ]);
    assert.equal(at.rows.N9?.result, "pass");
    assert.equal(at.passed, true);
  });

  test("every required row is declared by some qualification test file, and no other row is", () => {
    const dir = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "coverage-qualification"
    );
    const declared = new Set<string>();
    for (const file of fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".qual.ts"))) {
      for (const m of fs
        .readFileSync(path.join(dir, file), "utf8")
        .matchAll(VARIANT_LITERAL)) {
        declared.add(rowOf(m[1] ?? ""));
      }
    }
    assert.deepEqual(
      [...declared].sort(compareRows),
      [...REQUIRED_ROWS].sort(compareRows)
    );
  });

  test("orders W rows before N rows, numerically", () => {
    assert.deepEqual(["N2", "W10", "N10", "W2"].sort(compareRows), [
      "W2",
      "W10",
      "N2",
      "N10",
    ]);
  });
});

describe("the receipt's run filters", () => {
  test("names file arguments and narrowing options, not value-taking options", () => {
    assert.deepEqual(
      cliFilters([
        "node",
        "playwright",
        "test",
        "--config",
        "c.ts",
        "--workers",
        "4",
        "w16",
      ]),
      ["file argument w16"]
    );
    assert.deepEqual(
      cliFilters(["node", "playwright", "test", "-g", "N9", "--last-failed"]),
      ["option -g N9", "option --last-failed"]
    );
    assert.deepEqual(
      cliFilters(["node", "playwright", "test", "--config=c.ts"]),
      []
    );
  });

  test("names a non-match-all grep, a grep invert and a shard", () => {
    assert.deepEqual(
      configFilters({ grep: MATCH_ALL, grepInvert: null, shard: null }),
      []
    );
    assert.equal(
      configFilters({
        grep: GREP_N9,
        grepInvert: GREP_X,
        shard: { current: 1, total: 2 },
      }).length,
      3
    );
  });
});

describe("the receipt requires every registered variant", () => {
  const receipt = (tests: TestOutcome[]) => receiptOf(tests);

  test("a full run of every registered variant passes", () => {
    const r = receipt(fullRun());
    assert.deepEqual(r.failures, []);
    assert.equal(r.passed, true);
  });

  test("a skipped sibling variant beside a passing one fails the receipt", () => {
    const tests = fullRun().map((t) =>
      t.variant === "W6:close-survives"
        ? { ...t, outcome: "skipped" as const }
        : t
    );
    const r = receipt(tests);
    assert.equal(r.passed, false);
    assert.equal(r.rows.W6?.result, "fail");
  });

  test("a missing registered variant fails the receipt", () => {
    const r = receipt(fullRun().filter((t) => t.variant !== "N6:remove"));
    assert.equal(r.passed, false);
    assert.equal(r.rows.N6?.result, "fail");
  });

  test("a race row's minimum applies per variant: all sixty W2 runs from one delay fail", () => {
    const others = fullRun().filter((t) => t.row !== "W2");
    const oneDelay = Array.from({ length: 60 }, () => outcome("W2:delay-0ms"));
    const r = receipt([...others, ...oneDelay]);
    assert.equal(r.passed, false);
    assert.equal(r.rows.W2?.result, "fail");
    const nineOfOne = fullRun().filter((t) => t.variant !== "W2:delay-30ms");
    const short = receipt([
      ...nineOfOne,
      ...Array.from({ length: 9 }, () => outcome("W2:delay-30ms")),
    ]);
    assert.equal(short.passed, false);
  });

  test("a race variant below its registered pass rate fails even when the row's pooled rate would pass", () => {
    const tests = fullRun();
    const i = tests.findIndex((t) => t.variant === "N16:cross-site");
    tests[i] = {
      ...outcome("N16:cross-site", "failed"),
      registeredPassRate: 0.95,
    };
    for (const t of tests) {
      if (t.row === "N16") {
        t.registeredPassRate = 0.95;
      }
    }
    assert.equal(receipt(tests).passed, false);
  });

  test("a test naming an unregistered variant, or no variant, fails the receipt", () => {
    assert.equal(receipt([...fullRun(), outcome("N1:invented")]).passed, false);
    assert.equal(
      receipt([
        ...fullRun(),
        { ...outcome("N1:outside-between"), variant: null },
      ]).passed,
      false
    );
  });

  test("the variants the qualification files declare are exactly the registry", () => {
    const dir = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "coverage-qualification"
    );
    const declared = new Set<string>();
    for (const file of fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".qual.ts"))) {
      for (const m of fs
        .readFileSync(path.join(dir, file), "utf8")
        .matchAll(VARIANT_LITERAL)) {
        declared.add(m[1] ?? "");
      }
    }
    assert.deepEqual([...declared].sort(), registeredVariantIds().sort());
    assert.deepEqual(
      Object.keys(REQUIRED_VARIANTS).sort(compareRows),
      [...REQUIRED_ROWS].sort(compareRows)
    );
  });
});

const STAGE2_ROOT =
  "file:///home/runner/work/_temp/desktop-e2e-coverage-qualification/root";
const STAGE2_NESTED_WORKER = `${STAGE2_ROOT}/apps/desktop/dist/coverage-qualification/nested-worker.cjs`;
const STAGE2_CLI = `${STAGE2_ROOT}/tools/coverage-qualification-cli.cjs`;
const STAGE2_PRELOAD =
  "file:///home/runner/work/closedloop-ai/closedloop-ai/apps/desktop/test/e2e/helpers/desktop-e2e-coverage-main-preload.cjs";

describe("N20's instrument script matcher", () => {
  test("a directory holding the prefix never makes a fixture script the instrument's", () => {
    assert.equal(isInstrumentScriptUrl(STAGE2_NESTED_WORKER), false);
    assert.equal(isInstrumentScriptUrl(STAGE2_CLI), false);
  });

  test("the coverage preload is the instrument's wherever the checkout sits", () => {
    assert.equal(isInstrumentScriptUrl(STAGE2_PRELOAD), true);
    assert.equal(isInstrumentScriptUrl(`${STAGE2_PRELOAD}?v=1#x`), true);
    assert.equal(
      isInstrumentScriptUrl(pathToFileURL(COVERAGE_MAIN_PRELOAD).href),
      true
    );
  });

  test("renderer, builtin and empty URLs are not the instrument's", () => {
    for (const url of ["app://renderer/entry.mjs", "node:events", ""]) {
      assert.equal(isInstrumentScriptUrl(url), false, url);
    }
  });

  test("no staged fixture file is named like an instrument file", () => {
    const named = listFiles(FIXTURE_SOURCE_DIR).filter((f) =>
      isInstrumentScriptUrl(
        pathToFileURL(path.join(FIXTURE_SOURCE_DIR, f)).href
      )
    );
    assert.deepEqual(named, []);
  });
});

describe("the qualification global setup", () => {
  const saved = {
    [QUALIFICATION_DIR_ENV]: process.env[QUALIFICATION_DIR_ENV],
    [QUALIFICATION_ROOT_ENV]: process.env[QUALIFICATION_ROOT_ENV],
  };
  const made: string[] = [];

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
    for (const dir of made.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("removes an earlier run's receipt, so a run that dies before its end leaves none", () => {
    const dir = fs.mkdtempSync(path.join(tmpdir(), "coverage-qualification-"));
    made.push(dir);
    process.env[QUALIFICATION_DIR_ENV] = dir;
    process.env[QUALIFICATION_ROOT_ENV] = path.join(dir, "root");
    fs.writeFileSync(path.join(dir, RECEIPT_FILE), '{"passed":true}');
    globalSetup();
    assert.equal(fs.existsSync(path.join(dir, RECEIPT_FILE)), false);
    assert.ok(fs.existsSync(path.join(dir, "root")), "the fixture is staged");
  });
});

const PASSED_RUN = { status: "passed", filters: [] as string[] };

function gitAnswering(status: string | null): GitRunner {
  return (args) => {
    if (args[0] === "rev-parse") {
      return "abc123\n";
    }
    if (status === null) {
      throw new Error("not a git repository");
    }
    return status;
  };
}

function sha256(file: string): string {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

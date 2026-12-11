import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, test } from "vitest";
import {
  APP_CHUNK,
  APP_ENTRY,
  LAUNCH,
  LaunchLog,
  MAIN_PID,
  PRELOAD,
  writeCoverageFile,
  writePreloadOutput,
} from "./desktop-e2e-coverage-ledger.test-fixtures.js";
import {
  type LaunchRecord,
  reduceLaunchDir,
} from "./e2e/helpers/desktop-e2e-coverage-reduce.js";

const TAKE = `coverage-${MAIN_PID}-1794520000000-0.json`;
const EXIT = `coverage-${MAIN_PID}-1794520000001-0.json`;
const WORKER = `coverage-${MAIN_PID}-1794520000002-1.json`;
const CLI = "coverage-5555-1794520000003-0.json";
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function root(): string {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "desktop-e2e-record-"));
  dirs.push(dir);
  return dir;
}

const mainJs = (checkout: string) =>
  pathToFileURL(path.join(checkout, "apps/desktop/dist/main/index.js")).href;
const workerJs = (checkout: string) =>
  pathToFileURL(path.join(checkout, "apps/desktop/dist/main/db-worker.js"))
    .href;

function reloadLog(): LaunchLog {
  return new LaunchLog()
    .window(1)
    .nav(1, 100)
    .document(1, 100, 4)
    .acked(1, 100)
    .script(1, 100, "10", APP_ENTRY, 6)
    .script(1, 100, "11", "app://renderer/main_window/assets/tail.js", 6)
    .reload(1, 100)
    .document(1, 100, 7)
    .script(1, 100, "20", PRELOAD, 8)
    .script(1, 100, "21", APP_ENTRY, 9, "e2")
    .script(1, 100, "22", APP_CHUNK, 9)
    .script(1, 100, "23", "node:internal/x", 8)
    .flushBegin()
    .take(1, 100, [
      ["10", APP_ENTRY],
      ["11", "app://renderer/main_window/assets/tail.js"],
      ["20", PRELOAD],
      ["21", APP_ENTRY],
      ["22", APP_CHUNK],
      ["23", "node:internal/x"],
    ])
    .flushDone();
}

function launchDir(
  log: LaunchLog,
  status: Record<string, unknown> = {}
): { dir: string; checkout: string } {
  const checkout = root();
  const dir = path.join(checkout, "raw", "spec", "t-r0", LAUNCH);
  writePreloadOutput(dir, log);
  fs.writeFileSync(
    path.join(dir, "launch.json"),
    JSON.stringify({
      format: "sa-e2e-cov-launch-status-1",
      instrument: "3",
      launch: LAUNCH,
      test: {
        testId: "t-a1",
        retry: 0,
        file: "a.spec.ts",
        title: "t-a1 title",
      },
      windowsSeen: 0,
      windowsWritten: 0,
      windowsFailed: [],
      main: "taken",
      closeMs: 200,
      errors: [],
      faultKnobs: {},
      ...status,
    })
  );
  writeCoverageFile(dir, TAKE, [
    { url: mainJs(checkout) },
    { url: "node:internal/main" },
  ]);
  writeCoverageFile(dir, EXIT, [{ url: mainJs(checkout), calls: 2 }]);
  writeCoverageFile(dir, WORKER, [{ url: workerJs(checkout) }]);
  writeCoverageFile(dir, CLI, [{ url: "node:internal/cli" }]);
  return { dir, checkout };
}

function reduce(
  log: LaunchLog,
  status?: Record<string, unknown>,
  edit?: (dir: string) => void
): LaunchRecord {
  const { dir, checkout } = launchDir(log, status);
  edit?.(dir);
  return reduceLaunchDir(dir, checkout);
}

describe("instrument 3 record", () => {
  test("a reloaded window: the live document's entry, the replaced one listed with its leftovers, main written", () => {
    const record = reduce(reloadLog());
    assert.deepEqual(
      record.windows.map((w) => [
        w.window,
        w.document,
        w.urlAtStart,
        w.navigations,
        w.scripts.map((s) => s.path),
      ]),
      [
        [
          1,
          1,
          "app://renderer/main_window/index.html",
          0,
          [
            "apps/desktop/dist/renderer/main_window/assets/index-xyz.js",
            "apps/desktop/dist/renderer/main_window/assets/view-123.js",
          ],
        ],
      ]
    );
    assert.deepEqual(record.status.windowsFailed, [
      { window: 1, document: 0, reason: "replaced" },
    ]);
    assert.deepEqual(record.status.droppedLeftovers, [
      { window: 1, document: 0, scripts: 2 },
    ]);
    assert.deepEqual(record.status.documents, {
      committed: 2,
      written: 1,
      failed: 1,
      rows: [
        {
          window: 1,
          document: 0,
          url: "app://renderer/main_window/index.html",
          state: "failed",
          reason: "replaced",
        },
        {
          window: 1,
          document: 1,
          url: "app://renderer/main_window/index.html",
          state: "written",
        },
      ],
    });
    assert.deepEqual(record.status.processes?.accounted, ["main", "renderer"]);
    assert.deepEqual(record.status.processes?.main, {
      pid: MAIN_PID,
      takeFile: TAKE,
      state: "written",
      files: 2,
    });
    assert.deepEqual(
      record.processes.map((p) => [p.file, p.pid, p.threadId, p.kind]),
      [
        [TAKE, MAIN_PID, 0, "main"],
        [EXIT, MAIN_PID, 0, "main"],
        [WORKER, MAIN_PID, 1, "worker"],
      ]
    );
    assert.equal(
      record.dropped.processes,
      1,
      "the CLI's file holds no app script"
    );
    assert.deepEqual(record.status.faultKnobs, {});
    assert.equal(record.status.windowsSeen, 1);
    assert.equal(record.status.windowsWritten, 1);
  });

  test("the preload bundle's script is kept in the live entry with its parsed hash", () => {
    const { dir, checkout } = launchDir(reloadLog());
    const preloadUrl = pathToFileURL(
      path.join(checkout, "apps/desktop/dist/main/preload.cjs")
    ).href;
    const log = reloadLog();
    const events = log.events.map((e) =>
      e.ev === "script" && e.url === PRELOAD ? { ...e, url: preloadUrl } : e
    );
    const take = log.takes.get(1);
    assert.ok(take);
    fs.writeFileSync(
      path.join(dir, "renderer", "events.jsonl"),
      `${events.map((e) => JSON.stringify(e)).join("\n")}\n`
    );
    fs.writeFileSync(
      path.join(dir, "renderer", "take-1.json"),
      JSON.stringify({
        ...take,
        result: take.result.map((s) =>
          s.url === PRELOAD ? { ...s, url: preloadUrl } : s
        ),
      })
    );
    const record = reduceLaunchDir(dir, checkout);
    const preload = record.windows[0]?.scripts.find(
      (s) => s.path === "apps/desktop/dist/main/preload.cjs"
    );
    assert.equal(preload?.sha256, `h-${PRELOAD}`);
    assert.equal(
      record.dropped.otherScripts,
      3,
      "node: internals of the entry, main and the CLI"
    );
    assert.equal(record.dropped.appScripts, 0);
  });

  test("N12 second launch: main's take file deleted, the exit file left: processes missing", () => {
    const record = reduce(reloadLog(), {}, (dir) =>
      fs.rmSync(path.join(dir, "main", TAKE))
    );
    assert.deepEqual(record.status.processes?.main, {
      pid: MAIN_PID,
      takeFile: TAKE,
      state: "missing",
      files: 1,
    });
  });

  test("N12 third launch: every main file deleted: processes missing", () => {
    const record = reduce(reloadLog(), {}, (dir) => {
      fs.rmSync(path.join(dir, "main", TAKE));
      fs.rmSync(path.join(dir, "main", EXIT));
    });
    assert.deepEqual(record.status.processes?.main, {
      pid: MAIN_PID,
      takeFile: TAKE,
      state: "missing",
      files: 0,
    });
  });

  test("N12 fourth launch: main's take file truncated: unreadable and missing, never written", () => {
    const record = reduce(reloadLog(), {}, (dir) =>
      fs.writeFileSync(path.join(dir, "main", TAKE), '{"result":[')
    );
    assert.deepEqual(record.dropped.unreadable, [`main/${TAKE}`]);
    assert.equal(record.status.processes?.main?.state, "missing");
  });

  test("N12 fifth launch and N23: no flush, main written from its exit file, every document flush_not_run", () => {
    const log = reloadLog();
    log.flush = null;
    const record = reduce(log, { main: "not taken" }, (dir) =>
      fs.rmSync(path.join(dir, "main", TAKE))
    );
    assert.deepEqual(record.status.processes?.main, {
      pid: MAIN_PID,
      takeFile: null,
      state: "written",
      files: 1,
    });
    assert.deepEqual(
      record.status.windowsFailed?.map((f) => f.reason),
      ["flush_not_run", "flush_not_run"]
    );
    assert.deepEqual(record.windows, []);
  });

  test("N12 a flush that ran but whose main take wrote no file: main missing, never written from the exit file", () => {
    const log = reloadLog();
    log.flush = log.flush && { ...log.flush, mainTakeFile: null };
    const record = reduce(
      log,
      { main: "failed: the main take wrote no file" },
      (dir) => fs.rmSync(path.join(dir, "main", TAKE))
    );
    assert.deepEqual(record.status.processes?.main, {
      pid: MAIN_PID,
      takeFile: null,
      state: "missing",
      files: 1,
    });
  });

  test("N14 an app script the reducer could not keep (an app URL outside the build) is counted in appScripts", () => {
    const record = reduce(reloadLog(), {}, (dir) => {
      const file = path.join(dir, "main", WORKER);
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      data.result[0].url = "app://renderer/../escape.js";
      fs.writeFileSync(file, JSON.stringify(data));
    });
    assert.equal(record.dropped.appScripts, 1);
  });

  test("N14 a malformed functions list makes its coverage file unreadable, never a silently dropped script", () => {
    const record = reduce(reloadLog(), {}, (dir) => {
      const file = path.join(dir, "main", WORKER);
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      data.result[0].functions = "not a list";
      fs.writeFileSync(file, JSON.stringify(data));
    });
    assert.ok(record.dropped.unreadable.includes(`main/${WORKER}`));
  });

  test("an unreadable event log or one naming another launch leaves the ledger unaccounted", () => {
    const garbled = reduce(reloadLog(), {}, (dir) =>
      fs.appendFileSync(path.join(dir, "renderer", "events.jsonl"), "{nope\n")
    );
    assert.equal(garbled.status.documents, null);
    assert.ok(garbled.dropped.unreadable.includes("renderer/events.jsonl"));
    const foreign = reduce(new LaunchLog("another-launch").window(1));
    assert.equal(foreign.status.documents, null);
  });

  test("4.13 a knob the harness or the preload ran under is in faultKnobs", () => {
    const record = reduce(reloadLog(), { faultKnobs: { skipFlush: true } });
    assert.deepEqual(record.status.faultKnobs, { skipFlush: true });
  });
});

const COUNT = "count";
const STRING = "string";
const GOLDEN_SHAPE = {
  format: STRING,
  launch: STRING,
  dropped: {
    appScripts: COUNT,
    otherScripts: COUNT,
    processes: COUNT,
    scripts: COUNT,
    unreadable: [STRING],
  },
  processes: [
    {
      file: STRING,
      pid: COUNT,
      threadId: COUNT,
      scripts: [
        {
          path: STRING,
          functions: [
            { "block?": "boolean", "functionName?": STRING, ranges: [[COUNT]] },
          ],
        },
      ],
    },
  ],
  windows: [
    {
      window: COUNT,
      document: COUNT,
      navigations: COUNT,
      pageUrl: STRING,
      urlAtStart: STRING,
      scripts: [
        {
          path: STRING,
          sha256: STRING,
          functions: [
            { "block?": "boolean", "functionName?": STRING, ranges: [[COUNT]] },
          ],
        },
      ],
    },
  ],
  status: {
    format: STRING,
    main: STRING,
    test: { file: STRING, retry: COUNT, testId: STRING, title: STRING },
    windowsSeen: COUNT,
    windowsWritten: COUNT,
    windowsFailed: [{ window: COUNT, document: COUNT, reason: STRING }],
    documents: {
      committed: COUNT,
      written: COUNT,
      failed: COUNT,
      rows: [
        {
          window: COUNT,
          document: COUNT,
          url: STRING,
          state: STRING,
          "reason?": STRING,
        },
      ],
    },
    droppedLeftovers: [{ window: COUNT, document: COUNT, scripts: COUNT }],
    faultKnobs: {},
    processes: {
      accounted: [STRING],
      main: { pid: COUNT, takeFile: STRING, state: STRING, files: COUNT },
    },
  },
} as const;
const OPTIONAL_EXTRA = new Set([
  "processes[].kind",
  "status.instrument",
  "status.launch",
  "status.closeMs",
  "status.errors",
  "status.timings",
  "status.processes.census",
]);

type Shape = string | readonly Shape[] | { readonly [key: string]: Shape };

function typeOf(value: unknown): string {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0 ? COUNT : "number";
  }
  return Array.isArray(value) ? "array" : typeof value;
}

function shapeDiff(value: unknown, shape: Shape, at: string): string[] {
  if (typeof shape === "string") {
    return typeOf(value) === shape
      ? []
      : [`${at}: ${typeOf(value)}, golden ${shape}`];
  }
  if (Array.isArray(shape)) {
    if (!Array.isArray(value)) {
      return [`${at}: ${typeOf(value)}, golden a list`];
    }
    return value.flatMap((item) =>
      shapeDiff(item, shape[0] as Shape, `${at}[]`)
    );
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return [`${at}: ${typeOf(value)}, golden object`];
  }
  const record = value as Record<string, unknown>;
  const fields = shape as { readonly [key: string]: Shape };
  const out: string[] = [];
  for (const [rawKey, sub] of Object.entries(fields)) {
    const key = rawKey.replace("?", "");
    if (key in record) {
      out.push(...shapeDiff(record[key], sub, at ? `${at}.${key}` : key));
    } else if (!rawKey.endsWith("?")) {
      out.push(`${at ? `${at}.` : ""}${key}: missing`);
    }
  }
  for (const key of Object.keys(record)) {
    const where = at ? `${at}.${key}` : key;
    if (!(key in fields || `${key}?` in fields || OPTIONAL_EXTRA.has(where))) {
      out.push(`${where}: not in the golden record`);
    }
  }
  return out;
}

describe("the clean record against closedloop-intel's golden instrument 3 record", () => {
  test("every field the golden record holds, with its type, and nothing the reader does not expect", () => {
    const record = reduce(reloadLog());
    assert.deepEqual(shapeDiff(record, GOLDEN_SHAPE, ""), []);
  });
});

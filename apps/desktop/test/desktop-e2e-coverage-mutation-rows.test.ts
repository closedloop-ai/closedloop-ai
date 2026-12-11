import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, test, vi } from "vitest";
import {
  APP_CHUNK,
  APP_ENTRY,
  cleanLaunch,
  LAUNCH,
  LaunchLog,
  MAIN_PID,
  writeCoverageFile,
  writePreloadOutput,
} from "./desktop-e2e-coverage-ledger.test-fixtures.js";
import {
  judgedFromDisk,
  runPreload,
} from "./desktop-e2e-coverage-preload-stub.test-fixtures.js";
import {
  type CoverageTestIdentity,
  instrumentCoverageApp,
  prepareCoverageLaunch,
} from "./e2e/helpers/desktop-e2e-coverage.js";
import {
  DocumentLoss,
  type JudgeInput,
  type Judgement,
  judgeLaunch,
} from "./e2e/helpers/desktop-e2e-coverage-ledger.js";
import {
  coverageFileSchema,
  FLUSH_FILE,
} from "./e2e/helpers/desktop-e2e-coverage-ledger-events.js";
import {
  QUALIFICATION_DIR_ENV,
  QUALIFICATION_KNOBS_ENV,
} from "./e2e/helpers/desktop-e2e-coverage-qualification.js";
import {
  CHECKOUT_ROOT,
  type LaunchRecord,
  reduceLaunchDir,
} from "./e2e/helpers/desktop-e2e-coverage-reduce.js";

const judgeOverride = vi.hoisted(() => ({
  edit: null as null | ((out: Judgement) => Judgement),
}));
vi.mock(
  "./e2e/helpers/desktop-e2e-coverage-ledger.js",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("./e2e/helpers/desktop-e2e-coverage-ledger.js")
      >();
    return {
      ...actual,
      judgeLaunch: (input: JudgeInput) => {
        const out = actual.judgeLaunch(input);
        return out && judgeOverride.edit ? judgeOverride.edit(out) : out;
      },
    };
  }
);

const SUB = "SUBFRAME";
const LATE = "app://renderer/main_window/assets/late.js";
const TAKE = `coverage-${MAIN_PID}-1794520000000-0.json`;
const EXIT = `coverage-${MAIN_PID}-1794520000001-0.json`;
const DAEMON = "coverage-5555-1794520000003-0.json";
const dirs: string[] = [];
const savedEnv = {
  [QUALIFICATION_DIR_ENV]: process.env[QUALIFICATION_DIR_ENV],
  [QUALIFICATION_KNOBS_ENV]: process.env[QUALIFICATION_KNOBS_ENV],
};

afterEach(() => {
  judgeOverride.edit = null;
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
  const dir = fs.mkdtempSync(path.join(tmpdir(), "desktop-e2e-mutation-"));
  dirs.push(dir);
  return dir;
}

class FakeApp extends EventEmitter {
  private planned = false;
  evaluate(): Promise<unknown> {
    if (this.planned) {
      return Promise.resolve({
        mainTakeFile: `coverage-${MAIN_PID}-1-0.json`,
      });
    }
    this.planned = true;
    return Promise.resolve({ budgetMs: 3500 });
  }
  close(): Promise<void> {
    this.emit("close");
    return Promise.resolve();
  }
}

function judge(log: LaunchLog): Judgement {
  const out = judgeLaunch(log.input());
  if (out === null) {
    throw new Error("the log was refused");
  }
  return out;
}

function reasons(out: Judgement): string[] {
  return out.documents.map(
    (d) => `${d.window}/${d.document}:${d.reason ?? "written"}`
  );
}

function entryIds(out: Judgement, window: number, document: number): string[] {
  const doc = out.documents.find(
    (d) => d.window === window && d.document === document
  );
  return (doc?.scripts ?? []).map((s) => s.scriptId).sort();
}

function firstDocument(): LaunchLog {
  return new LaunchLog()
    .window(1)
    .nav(1, 100)
    .document(1, 100, 4)
    .acked(1, 100)
    .script(1, 100, "11", APP_ENTRY, 6);
}

const fileUrl = (checkout: string, rel: string) =>
  pathToFileURL(path.join(checkout, rel)).href;

type MainFiles = Record<string, { url: string; calls?: number }[]>;

function reduce(
  log: LaunchLog,
  mainFiles: (checkout: string) => MainFiles,
  status: Record<string, unknown> = {},
  edit?: (dir: string) => void
): LaunchRecord {
  const checkout = tempDir();
  const dir = path.join(checkout, "raw", "spec", "t-r0", LAUNCH);
  writePreloadOutput(dir, log);
  fs.writeFileSync(
    path.join(dir, "launch.json"),
    JSON.stringify({
      format: "sa-e2e-cov-launch-status-1",
      instrument: "3",
      launch: LAUNCH,
      main: "taken",
      faultKnobs: {},
      ...status,
    })
  );
  for (const [name, scripts] of Object.entries(mainFiles(checkout))) {
    writeCoverageFile(dir, name, scripts);
  }
  edit?.(dir);
  return reduceLaunchDir(dir, checkout);
}

type RawRange = { startOffset: number; endOffset: number; count: number };

function reduceWithMainEdit(
  log: LaunchLog,
  mainFiles: (checkout: string) => MainFiles,
  edit: (ranges: RawRange[]) => RawRange[]
): LaunchRecord {
  return reduce(log, mainFiles, {}, (dir) => {
    const file = path.join(dir, "main", TAKE);
    const data = coverageFileSchema.parse(
      JSON.parse(fs.readFileSync(file, "utf8"))
    );
    const fn = data.result[0]?.functions[1];
    if (fn === undefined) {
      throw new Error("the fixture's take file has no second function to edit");
    }
    fn.ranges = edit(fn.ranges);
    fs.writeFileSync(file, JSON.stringify(data));
  });
}

const mainTakeOnly = (checkout: string): MainFiles => ({
  [TAKE]: [{ url: fileUrl(checkout, "apps/desktop/dist/main/index.js") }],
});

const mainTakeAndChunkExit = (checkout: string): MainFiles => ({
  [TAKE]: [{ url: fileUrl(checkout, "apps/desktop/dist/main/index.js") }],
  [EXIT]: [
    {
      url: fileUrl(checkout, "apps/desktop/dist/main/chunk-late.js"),
      calls: 2,
    },
  ],
});

function reconciliationProblems(record: LaunchRecord): string[] {
  const documents = record.status.documents;
  if (!documents) {
    return ["status.documents is not written"];
  }
  const failed = record.status.windowsFailed ?? [];
  const problems: string[] = [];
  const check = (ok: boolean, problem: string) => {
    if (!ok) {
      problems.push(problem);
    }
  };
  check(documents.written === record.windows.length, "written != entries");
  check(documents.failed === failed.length, "failed != windowsFailed items");
  check(
    documents.committed === documents.written + documents.failed,
    "committed != written + failed"
  );
  check(documents.rows.length === documents.committed, "rows != committed");
  for (const entry of record.windows) {
    const row = documents.rows.find(
      (r) => r.window === entry.window && r.document === entry.document
    );
    check(
      row?.state === "written" && row.url === entry.urlAtStart,
      `entry ${entry.window}/${entry.document} has no matching written row`
    );
  }
  for (const item of failed) {
    const row = documents.rows.find(
      (r) => r.window === item.window && r.document === item.document
    );
    check(
      row?.state === "failed" && row.reason === item.reason,
      `item ${item.window}/${item.document} has no matching failed row`
    );
  }
  const byWindow = new Map<number, number[]>();
  for (const row of documents.rows) {
    byWindow.set(row.window, [
      ...(byWindow.get(row.window) ?? []),
      row.document,
    ]);
  }
  for (const [window, indexes] of byWindow) {
    const sorted = [...indexes].sort((x, y) => x - y);
    check(
      sorted.every((k, i) => k === i),
      `window ${window} document indexes ${sorted.join(",")} are not 0..n`
    );
  }
  return problems;
}

describe("W15 mutation rows: attribution (PLN-2298 section 4.4)", () => {
  test("M02 attribution by epoch: a script parsed in a dead document's context after the clears that ended it stays that document's leftover", () => {
    const log = firstDocument()
      .reload(1, 100)
      .document(1, 100, 7)
      .script(1, 100, "21", APP_ENTRY, 9, "h2")
      .script(1, 100, "15", LATE, 6);
    log
      .flushBegin()
      .take(1, 100, [
        ["11", APP_ENTRY],
        ["15", LATE],
        ["21", APP_ENTRY],
      ])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), ["1/0:replaced", "1/1:written"]);
    assert.deepEqual(entryIds(out, 1, 1), ["21"]);
    assert.deepEqual(out.leftovers, [{ window: 1, document: 0, scripts: 2 }]);
    assert.deepEqual(out.notKept, { app: 0, other: 0 });
  });

  test("M12b a conflicting second scriptParsed never rebinds the first: the take's report resolves through the first binding", () => {
    const log = firstDocument()
      .reload(1, 100)
      .document(1, 100, 7)
      .script(1, 100, "21", APP_ENTRY, 9, "h2")
      .script(1, 100, "11", APP_CHUNK, 9);
    log
      .flushBegin()
      .take(1, 100, [
        ["11", APP_ENTRY],
        ["21", APP_ENTRY],
      ])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), [
      "1/0:replaced",
      `1/1:${DocumentLoss.ScriptIdentityConflict}`,
    ]);
    assert.deepEqual(out.leftovers, [{ window: 1, document: 0, scripts: 1 }]);
    assert.deepEqual(out.notKept, { app: 1, other: 0 });
  });

  test("M12c a context id created again never rebinds the first context: its scripts stay with the first context's document", () => {
    const log = firstDocument().reload(1, 100);
    log
      .ctx(1, 100, 7, {
        isDefault: false,
        name: "__playwright_utility_world_page",
      })
      .ctx(1, 100, 8, { isDefault: false })
      .ctx(1, 100, 6)
      .script(1, 100, "21", APP_ENTRY, 8, "h2");
    log
      .flushBegin()
      .take(1, 100, [
        ["11", APP_ENTRY],
        ["21", APP_ENTRY],
      ])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), [
      "1/0:replaced",
      `1/1:${DocumentLoss.ContextIdReused}`,
    ]);
    assert.deepEqual(out.leftovers, [{ window: 1, document: 0, scripts: 1 }]);
    assert.deepEqual(out.notKept, { app: 1, other: 0 });
  });
});

describe("W15 mutation rows: historical subframes (PLN-2298 section 4.4, N6)", () => {
  test("M05b a subframe of a document since replaced still loses that document as subframe_build_script", () => {
    const log = firstDocument()
      .ctx(1, 100, 20, { frameId: SUB })
      .script(1, 100, "30", APP_CHUNK, 20);
    log
      .reload(1, 100)
      .document(1, 100, 7)
      .script(1, 100, "21", APP_ENTRY, 9, "h2");
    log
      .flushBegin()
      .take(1, 100, [["21", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.SubframeBuildScript}`,
      "1/1:written",
    ]);
  });

  test("M05b a subframe created before its lifetime's first commit loses the document that commits next", () => {
    const log = firstDocument().gone(1);
    log
      .clear(1, 200)
      .ctx(1, 200, 2, { frameId: SUB })
      .script(1, 200, "31", APP_CHUNK, 2);
    log
      .nav(1, 200)
      .clear(1, 200)
      .ctx(1, 200, 3)
      .ctx(1, 200, 4, { isDefault: false })
      .script(1, 200, "7", APP_ENTRY, 3);
    log
      .flushBegin()
      .take(1, 200, [["7", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.Crashed}`,
      `1/1:${DocumentLoss.SubframeBuildScript}`,
    ]);
  });
});

describe("W15 mutation rows: the record (PLN-2298 section 5.2)", () => {
  test("M01 reconciliation: a document written with no build script counts as written, and the summary reconciles", () => {
    const outside = "https://example.test/";
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100, outside)
      .document(1, 100, 4)
      .acked(1, 100)
      .script(1, 100, "13", "node:internal/x", 5);
    log
      .flushBegin()
      .take(1, 100, [["13", "node:internal/x"]])
      .flushDone();
    const record = reduce(log, mainTakeAndChunkExit);
    assert.deepEqual(
      record.windows.map((w) => [
        w.window,
        w.document,
        w.urlAtStart,
        w.scripts,
      ]),
      [[1, 0, outside, []]]
    );
    assert.deepEqual(record.status.documents, {
      committed: 1,
      written: 1,
      failed: 0,
      rows: [{ window: 1, document: 0, url: outside, state: "written" }],
    });
    assert.deepEqual(reconciliationProblems(record), []);
  });

  test("M01 reconciliation: a reloaded launch's summary reconciles row by row with its entries and items", () => {
    const log = firstDocument()
      .reload(1, 100)
      .document(1, 100, 7)
      .script(1, 100, "21", APP_ENTRY, 9, "h2");
    log
      .flushBegin()
      .take(1, 100, [
        ["11", APP_ENTRY],
        ["21", APP_ENTRY],
      ])
      .flushDone();
    assert.deepEqual(
      reconciliationProblems(reduce(log, mainTakeAndChunkExit)),
      []
    );
  });

  test("M17b an empty-url script is never kept in an entry; it is counted in otherScripts", () => {
    const log = firstDocument().script(1, 100, "16", "", 6);
    log
      .flushBegin()
      .take(1, 100, [
        ["11", APP_ENTRY],
        ["16", ""],
      ])
      .flushDone();
    const record = reduce(log, mainTakeAndChunkExit);
    assert.deepEqual(
      record.windows.map((w) => w.scripts.map((s) => s.path)),
      [["apps/desktop/dist/renderer/main_window/assets/index-xyz.js"]]
    );
    assert.equal(record.dropped.otherScripts, 1);
    assert.equal(record.dropped.appScripts, 0);
  });

  test("M21e take scripts the judge could not keep are counted in the split drops, app and other apart", () => {
    const log = firstDocument();
    log
      .flushBegin()
      .take(1, 100, [
        ["11", APP_ENTRY],
        ["98", APP_CHUNK],
        ["99", "node:internal/y"],
      ])
      .flushDone();
    const record = reduce(log, mainTakeAndChunkExit);
    assert.deepEqual(record.status.windowsFailed, [
      { window: 1, document: 0, reason: DocumentLoss.UnattributedScript },
    ]);
    assert.equal(record.dropped.appScripts, 2);
    assert.equal(record.dropped.otherScripts, 1);
    assert.equal(record.dropped.scripts, 3);
  });
});

describe("W15 mutation rows: main by pid (PLN-2298 section 4.12, N12)", () => {
  test("M18 M19 main's exit file without index.js is main's by pid, summed with its take", () => {
    const log = firstDocument();
    log
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    const record = reduce(log, mainTakeAndChunkExit);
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
      ]
    );
  });

  test("M18 a process of another pid running index.js is never main's", () => {
    const log = firstDocument();
    log
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    const record = reduce(log, (checkout) => {
      const index = [
        { url: fileUrl(checkout, "apps/desktop/dist/main/index.js") },
      ];
      return { [TAKE]: index, [EXIT]: index, [DAEMON]: index };
    });
    assert.deepEqual(record.status.processes?.main, {
      pid: MAIN_PID,
      takeFile: TAKE,
      state: "written",
      files: 2,
    });
    assert.deepEqual(
      record.processes.map((p) => [p.file, p.pid, p.kind]),
      [
        [TAKE, MAIN_PID, "main"],
        [EXIT, MAIN_PID, "main"],
        [DAEMON, 5555, "unknown"],
      ]
    );
  });

  test("M19 with no flush, main is written from an exit file that holds no index.js", () => {
    const log = firstDocument();
    const record = reduce(
      log,
      (checkout) => ({ [EXIT]: mainTakeAndChunkExit(checkout)[EXIT] ?? [] }),
      { main: "not taken" }
    );
    assert.deepEqual(record.status.processes?.main, {
      pid: MAIN_PID,
      takeFile: null,
      state: "written",
      files: 1,
    });
    assert.deepEqual(
      record.status.windowsFailed?.map((f) => f.reason),
      [DocumentLoss.FlushNotRun]
    );
  });
});

describe("W15 mutation rows: fault knobs (PLN-2298 section 4.13)", () => {
  test("M22b a knob the preload ran under is in faultKnobs even when the harness saw none", () => {
    const log = firstDocument();
    const [start] = log.events;
    assert.ok(start?.ev === "preload_start");
    log.events[0] = { ...start, knobs: { startDelayMs: 5 } };
    log
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    const record = reduce(log, mainTakeAndChunkExit);
    assert.deepEqual(record.status.faultKnobs, { startDelayMs: 5 });
  });

  test("M22e the harness writes a qualification launch's knobs into the record it reduces", async () => {
    const qualification = tempDir();
    process.env[QUALIFICATION_DIR_ENV] = qualification;
    process.env[QUALIFICATION_KNOBS_ENV] = JSON.stringify({
      deleteAllMainFiles: true,
    });
    const identity: CoverageTestIdentity = {
      testId: "m22e-0001",
      retry: 0,
      file: path.join(CHECKOUT_ROOT, "apps/desktop/test/e2e/m22e.spec.ts"),
      title: "m22e",
    };
    const { launch } = prepareCoverageLaunch(
      { args: ["entry.js"] },
      path.join(qualification, "cov"),
      identity
    );
    assert.ok(launch);
    const app = new FakeApp();
    instrumentCoverageApp(app, launch);
    await app.close();
    await new Promise((resolve) => setImmediate(resolve));
    const record = JSON.parse(
      gunzipSync(
        fs.readFileSync(path.join(launch.outDir, `${launch.launch}.json.gz`))
      ).toString("utf8")
    ) as LaunchRecord;
    assert.deepEqual(record.status.faultKnobs, { deleteAllMainFiles: true });
  });
});

describe("W15 mutation rows: the preload under a stub electron (PLN-2298 sections 4.2, 4.3 and 4.7)", () => {
  test("P01 P02 a failed append leaves a gap in seq and writeFailed in the exit marker; the judge refuses the log", () => {
    const run = runPreload(tempDir(), {
      windows: [{ id: 1, navigations: 1 }],
      flushes: 1,
      failAppendAt: 3,
    });
    const seqs = run.lines.map((l) => l.seq);
    assert.equal(seqs.includes(3), false, "the failed line's number is gone");
    assert.deepEqual(seqs.slice(0, 3), [0, 1, 2]);
    assert.equal(seqs[3], 4, "the next line keeps counting attempts");
    assert.equal(run.end?.writeFailed, true);
    assert.equal(run.end?.lastSeq, seqs.at(-1));
    assert.equal(judgedFromDisk(run.launchDir), null);
  });

  test("P03 a line logged after exit rewrites the exit marker, so the log reads whole", () => {
    const run = runPreload(tempDir(), {
      windows: [{ id: 1, navigations: 1 }],
      flushes: 1,
      destroyAfterExit: [1],
    });
    const last = run.lines.at(-1);
    assert.equal(last?.ev, "destroyed");
    assert.ok(
      run.lines.findIndex((l) => l.ev === "main_exit") < run.lines.length - 1
    );
    assert.equal(run.end?.lastSeq, last?.seq);
    assert.equal(run.end?.writeFailed, false);
    assert.equal(run.end?.launch, LAUNCH);
    assert.notEqual(judgedFromDisk(run.launchDir), null);
  });

  test("M14 M15 M16b P05 P06 one take per committed webContents, under its grown cap, bound to its take_issued; no marker before the flush", () => {
    const run = runPreload(tempDir(), {
      windows: [
        { id: 1, navigations: 3 },
        { id: 2, navigations: 0 },
      ],
      flushes: 2,
    });
    assert.equal(run.driver.flushMarkerBeforeFlush, false);
    const issued = run.lines.filter((l) => l.ev === "take_issued");
    assert.deepEqual(
      issued.map((l) => [l.wc, l.deadDocuments, l.capMs]),
      [[1, 2, 1500 + 60 * 2]]
    );
    const take = JSON.parse(
      fs.readFileSync(
        path.join(run.launchDir, "renderer", "take-1.json"),
        "utf8"
      )
    );
    assert.equal(take.launch, LAUNCH);
    assert.equal(take.takeSeq, issued[0]?.seq);
    const flush = JSON.parse(
      fs.readFileSync(path.join(run.launchDir, FLUSH_FILE), "utf8")
    );
    assert.equal(flush.budgetMs, 2000 + 1500 + 60 * 2);
    assert.equal(flush.done, true);
    assert.equal(run.lines.filter((l) => l.ev === "flush_begin").length, 1);
  });

  test("P07 a listener registration that throws is logged track_failed and never reaches the app", () => {
    const run = runPreload(tempDir(), {
      windows: [
        { id: 1, navigations: 1 },
        { id: 3, throwOnListen: true },
      ],
      flushes: 1,
    });
    assert.deepEqual(run.driver.threw, []);
    assert.ok(run.lines.some((l) => l.ev === "track_failed" && l.wc === 3));
    assert.equal(judgedFromDisk(run.launchDir), null);
  });
});

describe("W15 mutation rows: detaches and take integrity (PLN-2298 sections 4.7 and 5.2)", () => {
  test("R03 a detach followed only by close lines and then destroyed is the window's own destruction: closed_before_app", () => {
    const log = firstDocument();
    log
      .window(2)
      .nav(2, 200)
      .ctx(2, 200, 1)
      .acked(2, 200)
      .detach(2)
      .close(2)
      .destroyed(2);
    log
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      "1/0:written",
      `2/0:${DocumentLoss.ClosedBeforeApp}`,
    ]);
  });

  test("R04 a detach mid-test is detached from that event on, even when the window is destroyed later", () => {
    const log = firstDocument();
    log
      .window(2)
      .nav(2, 200)
      .ctx(2, 200, 1)
      .acked(2, 200)
      .detach(2)
      .nav(2, 200)
      .destroyed(2);
    log
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      "1/0:written",
      `2/0:${DocumentLoss.Detached}`,
      `2/1:${DocumentLoss.Detached}`,
    ]);
  });

  test("R04 a detach before the take is never excused by the window's destruction at quit after the take", () => {
    const log = firstDocument().detach(1);
    log
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone()
      .close(1)
      .destroyed(1);
    assert.deepEqual(reasons(judge(log)), [`1/0:${DocumentLoss.Detached}`]);
  });

  test("R25 a take file holding fewer scripts than its take_result counted is take_failed, even with as many functions", () => {
    const log = cleanLaunch();
    const take = log.takes.get(1);
    assert.ok(take);
    const [a, b, c, d] = take.result;
    assert.ok(a && b && c && d);
    log.takes.set(1, {
      ...take,
      result: [a, b, { ...c, functions: [...c.functions, ...d.functions] }],
    });
    assert.deepEqual(reasons(judge(log)), [`1/0:${DocumentLoss.TakeFailed}`]);
  });

  test("R26 a take file holding more functions than its take_result counted is take_failed, with as many scripts", () => {
    const log = cleanLaunch();
    const take = log.takes.get(1);
    assert.ok(take);
    const [a, ...rest] = take.result;
    assert.ok(a);
    log.takes.set(1, {
      ...take,
      result: [{ ...a, functions: [...a.functions, ...a.functions] }, ...rest],
    });
    assert.deepEqual(reasons(judge(log)), [`1/0:${DocumentLoss.TakeFailed}`]);
  });

  test("R30 a function with an empty range list makes the renderer take and main's file unreadable", () => {
    const log = cleanLaunch();
    const take = log.takes.get(1);
    assert.ok(take);
    log.takes.set(1, {
      ...take,
      result: take.result.map((script, i) =>
        i === 1
          ? {
              ...script,
              functions: [
                { functionName: "f", isBlockCoverage: false, ranges: [] },
              ],
            }
          : script
      ),
    });
    const record = reduce(log, mainTakeOnly);
    assert.ok(record.dropped.unreadable.includes("renderer/take-1.json"));
    assert.deepEqual(record.windows, []);
    const intact = reduce(cleanLaunch(), mainTakeOnly);
    assert.equal(intact.status.processes?.main?.state, "written");
    const broken = reduceWithMainEdit(cleanLaunch(), mainTakeOnly, () => []);
    assert.ok(broken.dropped.unreadable.includes(`main/${TAKE}`));
    assert.equal(broken.status.processes?.main?.state, "missing");
  });

  test("R31 a range with a negative count or a fractional offset makes the renderer take and main's file unreadable", () => {
    const log = cleanLaunch();
    const take = log.takes.get(1);
    assert.ok(take);
    log.takes.set(1, {
      ...take,
      result: take.result.map((script, i) =>
        i === 1
          ? {
              ...script,
              functions: [
                {
                  functionName: "",
                  isBlockCoverage: true,
                  ranges: [{ startOffset: 0, endOffset: 10, count: -1 }],
                },
              ],
            }
          : script
      ),
    });
    const record = reduce(log, mainTakeOnly);
    assert.ok(record.dropped.unreadable.includes("renderer/take-1.json"));
    assert.deepEqual(record.windows, []);
    const broken = reduceWithMainEdit(cleanLaunch(), mainTakeOnly, (ranges) =>
      ranges.map((range, i) =>
        i === 0 ? { ...range, startOffset: 10.5 } : range
      )
    );
    assert.ok(broken.dropped.unreadable.includes(`main/${TAKE}`));
    assert.equal(broken.status.processes?.main?.state, "missing");
  });

  test("R43 the reducer refuses a judgement whose leftover names a document it does not list, in the unjudged ledger's shape", () => {
    judgeOverride.edit = (out) => ({
      ...out,
      leftovers: [...out.leftovers, { window: 9, document: 0, scripts: 1 }],
    });
    const record = reduce(cleanLaunch(), mainTakeAndChunkExit);
    judgeOverride.edit = null;
    assert.equal(record.status.documents, null);
    assert.deepEqual(record.windows, []);
    assert.deepEqual(record.status.windowsFailed, []);
    assert.deepEqual(record.status.droppedLeftovers, []);
    const clean = reduce(cleanLaunch(), mainTakeAndChunkExit);
    assert.notEqual(clean.status.documents, null);
    const written = clean.windows.reduce((n, w) => n + w.scripts.length, 0);
    assert.ok(written > 0, "the clean launch writes an entry with scripts");
    assert.equal(record.dropped.scripts, clean.dropped.scripts + written + 1);
    assert.equal(record.dropped.appScripts, clean.dropped.appScripts + written);
    assert.equal(record.dropped.otherScripts, clean.dropped.otherScripts);
  });
});

describe("W15 mutation rows: the exit seal (PLN-2298 section 4.2)", () => {
  test("U3 a seal that cannot be removed is overwritten unreadable, so a failed post-exit append and a failed replacement leave no seal", () => {
    const run = runPreload(tempDir(), {
      windows: [{ id: 1, navigations: 1 }],
      flushes: 1,
      navigateAfterExit: [1],
      failMarkerUnlinkAfterExit: true,
      failPostExitAppends: [0],
      failMarkerTmpWritesAfterExit: true,
    });
    const exitSeq = run.lines.find((l) => l.ev === "main_exit")?.seq ?? -1;
    assert.equal(
      run.lines.some((l) => l.seq > exitSeq),
      false,
      "the post-exit navigation line was not written"
    );
    assert.equal(judgedFromDisk(run.launchDir), null);
  });

  test("U4 a main process killed inside a post-exit append leaves no seal: the seal is removed before the append", () => {
    const run = runPreload(tempDir(), {
      windows: [{ id: 1, navigations: 1 }],
      flushes: 1,
      navigateAfterExit: [1],
      killAtPostExitAppend: 0,
    });
    assert.equal(run.lines.at(-1)?.ev, "main_exit");
    assert.equal(run.end, null);
    assert.equal(judgedFromDisk(run.launchDir), null);
  });
});

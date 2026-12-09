import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, test } from "vitest";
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
  type PreloadRun,
  runPreload,
} from "./desktop-e2e-coverage-preload-stub.test-fixtures.js";
import {
  DocumentLoss,
  type Judgement,
  judgeLaunch,
} from "./e2e/helpers/desktop-e2e-coverage-ledger.js";
import {
  COVERAGE_EVENTS_FORMAT,
  parseEvents,
} from "./e2e/helpers/desktop-e2e-coverage-ledger-events.js";
import { reduceLaunchDir } from "./e2e/helpers/desktop-e2e-coverage-reduce.js";

const TAKE = `coverage-${MAIN_PID}-1794520000000-0.json`;
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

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

function twoWindows(): LaunchLog {
  return new LaunchLog()
    .window(1)
    .nav(1, 100)
    .document(1, 100, 4)
    .acked(1, 100)
    .script(1, 100, "11", APP_ENTRY, 6)
    .attachFailed(2)
    .nav(2, 200)
    .destroyed(2)
    .flushBegin()
    .take(1, 100, [["11", APP_ENTRY]])
    .flushDone();
}

describe("PLN-2298 section 4.2: the event log is complete or the ledger is unaccounted", () => {
  test("the intact two-window launch lists the secondary window", () => {
    assert.deepEqual(reasons(judge(twoWindows())), [
      "1/0:written",
      `2/0:${DocumentLoss.AttachFailed}`,
    ]);
  });

  test("a dropped interior line (a gap in the numbering) refuses the log", () => {
    const log = cleanLaunch();
    log.events.splice(5, 1);
    assert.equal(judgeLaunch(log.input()), null);
  });

  test("two adjacent lines out of seq order refuse the log: a flush line ahead of the script line it interrupted (stage 1 W11)", () => {
    assert.notEqual(judgeLaunch(cleanLaunch().input()), null);
    const log = cleanLaunch();
    const at = log.events.findIndex((e) => e.ev === "flush_begin");
    const script = log.events[at - 1];
    const flush = log.events[at];
    assert.ok(script?.ev === "script" && flush);
    log.events.splice(at - 1, 2, flush, script);
    assert.equal(log.end()?.lastSeq, log.events.length - 1);
    assert.equal(judgeLaunch(log.input()), null);
  });

  test("every did_navigate of one webContents dropped: the window cannot vanish, the log is refused", () => {
    const log = twoWindows();
    const end = log.end();
    const at = log.events.findIndex(
      (e) => e.ev === "did_navigate" && e.wc === 2
    );
    log.events.splice(at, 1);
    log.endOverride = end;
    assert.equal(judgeLaunch(log.input()), null);
  });

  test("a log truncated at a complete line after a successful take is refused against its exit marker", () => {
    const log = twoWindows().close(1).destroyed(1);
    const end = log.end();
    log.events.splice(log.events.length - 2, 2);
    log.endOverride = end;
    assert.equal(judgeLaunch(log.input()), null);
  });

  test("no exit marker, one naming another launch, or one reporting a failed write refuses the log", () => {
    const missing = cleanLaunch();
    missing.endOverride = null;
    assert.equal(judgeLaunch(missing.input()), null);
    const foreign = cleanLaunch();
    foreign.endOverride = {
      ...(foreign.end() ?? missingEnd()),
      launch: "other",
    };
    assert.equal(judgeLaunch(foreign.input()), null);
    const failed = cleanLaunch();
    failed.endOverride = {
      ...(failed.end() ?? missingEnd()),
      writeFailed: true,
    };
    assert.equal(judgeLaunch(failed.input()), null);
  });

  test("a webContents with a take or a build script but no committed document refuses the log", () => {
    const take = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .window(2);
    take.flushBegin().take(1, 100, []).takeIssued(2, 300).flushDone();
    assert.equal(judgeLaunch(take.input()), null);
    const script = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .window(2);
    script
      .ctx(2, 300, 1)
      .script(2, 300, "1", APP_CHUNK, 1)
      .flushBegin()
      .take(1, 100, [])
      .flushDone();
    assert.equal(judgeLaunch(script.input()), null);
  });

  test("a listener registration that failed in the preload refuses the log", () => {
    const log = cleanLaunch().trackFailed(1);
    assert.equal(judgeLaunch(log.input()), null);
  });
});

describe("Operator ruling 1: no take at close; a close is logged and judged like any other moment", () => {
  test("the real preload sends no take at a close: the flush take is the window's only take, and the close changes no judgement", () => {
    const closed = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 1, close: true }],
      flushes: 1,
    });
    const own = closed.lines.filter((l) => l.wc === 1).map((l) => l.ev);
    assert.ok(own.includes("close"));
    assert.equal(
      own.some((ev) => ev.startsWith("close_take")),
      false,
      own.join(" ")
    );
    assert.deepEqual(closed.driver.takeCommands, [
      { wc: 1, duringFlush: true },
    ]);
    const open = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 1 }],
      flushes: 1,
    });
    const judgedClosed = judgedFromDisk(closed.launchDir);
    const judgedOpen = judgedFromDisk(open.launchDir);
    assert.ok(judgedClosed && judgedOpen);
    assert.deepEqual(reasons(judgedClosed), reasons(judgedOpen));
  });

  test("close prevented, window survives to the flush: the live document is written from the flush take", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log.script(1, 100, "11", APP_ENTRY, 6).close(1);
    log
      .script(1, 100, "12", APP_CHUNK, 6)
      .flushBegin()
      .take(1, 100, [
        ["11", APP_ENTRY],
        ["12", APP_CHUNK],
      ])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), ["1/0:written"]);
    assert.deepEqual(
      (out.documents[0]?.scripts ?? []).map((s) => s.scriptId).sort(),
      ["11", "12"]
    );
  });

  test("a close that destroyed the window before the flush stays closed_before_app", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .window(2)
      .nav(2, 200)
      .ctx(2, 200, 1)
      .acked(2, 200)
      .close(2)
      .detach(2)
      .destroyed(2);
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      "1/0:written",
      `2/0:${DocumentLoss.ClosedBeforeApp}`,
    ]);
  });

  test("a close with no flush at all leaves the document flush_not_run", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .script(1, 100, "11", APP_ENTRY, 6)
      .close(1);
    assert.deepEqual(reasons(judge(log)), [`1/0:${DocumentLoss.FlushNotRun}`]);
  });

  test("a close, then a reload: the first document replaced, the second written", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .close(1)
      .reload(1, 100)
      .document(1, 100, 7);
    log
      .script(1, 100, "21", APP_ENTRY, 9)
      .flushBegin()
      .take(1, 100, [["21", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.Replaced}`,
      "1/1:written",
    ]);
  });

  test("a window closed and destroyed at quit, after its flush take, is written", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .script(1, 100, "11", APP_ENTRY, 6);
    log
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone()
      .close(1)
      .detach(1)
      .destroyed(1);
    assert.deepEqual(reasons(judge(log)), ["1/0:written"]);
  });

  test("a window that stays open after its close is sent nothing but its attach commands until the flush", () => {
    const run = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 1, close: true, waitAfterCloseMs: 1000 }],
      flushes: 1,
    });
    const sent = (duringFlush: boolean) =>
      run.driver.commands
        .filter((c) => c.wc === 1 && c.duringFlush === duringFlush)
        .map((c) => c.method);
    assert.deepEqual(sent(false), [
      "Runtime.enable",
      "Debugger.enable",
      "Debugger.setSkipAllPauses",
      "Profiler.enable",
      "Profiler.startPreciseCoverage",
    ]);
    assert.deepEqual(sent(true), ["Profiler.takePreciseCoverage"]);
  });

  test("a window destroyed while its flush take is pending is judged by the take, never closed_before_app", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .script(1, 100, "11", APP_ENTRY, 6);
    log
      .flushBegin()
      .takeIssued(1, 100)
      .close(1)
      .detach(1)
      .destroyed(1)
      .takeFailed(1, 100)
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [`1/0:${DocumentLoss.TakeFailed}`]);
  });

  test("close_take_reset is no longer a loss reason", () => {
    assert.equal(
      (Object.values(DocumentLoss) as string[]).includes("close_take_reset"),
      false
    );
  });
});

describe("Operator ruling 1: a log from a build with close takes is refused, never misread", () => {
  const lines = (log: LaunchLog) => log.events.map((e) => JSON.stringify(e));

  test("a format 1 event log does not parse", () => {
    const text = lines(cleanLaunch())
      .map((l, i) =>
        i === 0 ? l.replace(COVERAGE_EVENTS_FORMAT, "sa-e2e-cov-events-1") : l
      )
      .join("\n");
    assert.equal(parseEvents(text), null);
  });

  for (const ev of ["close_take_issued", "close_take", "close_take_late"]) {
    test(`a ${ev} line makes the log unreadable`, () => {
      const all = lines(cleanLaunch());
      all.splice(
        5,
        0,
        JSON.stringify({
          ev,
          ms: 5,
          seq: 5,
          wc: 1,
          pid: 100,
          outcome: "result",
        })
      );
      assert.ok(parseEvents(lines(cleanLaunch()).join("\n")));
      assert.equal(parseEvents(all.join("\n")), null);
    });
  }
});

describe("PLN-2298 sections 4.3 and 4.7: a take is bound to its launch and to its take_issued", () => {
  test("a take file naming another launch or another take sequence is take_failed", () => {
    const launch = cleanLaunch();
    const take = launch.takes.get(1);
    assert.ok(take);
    launch.takes.set(1, { ...take, launch: "another-launch" });
    assert.deepEqual(reasons(judge(launch)), [
      `1/0:${DocumentLoss.TakeFailed}`,
    ]);
    const sequence = cleanLaunch();
    const own = sequence.takes.get(1);
    assert.ok(own);
    sequence.takes.set(1, { ...own, takeSeq: own.takeSeq + 1 });
    assert.deepEqual(reasons(judge(sequence)), [
      `1/0:${DocumentLoss.TakeFailed}`,
    ]);
  });

  test("a take file missing one script its take_result counted is take_failed", () => {
    const log = cleanLaunch();
    const take = log.takes.get(1);
    assert.ok(take);
    log.takes.set(1, { ...take, result: take.result.slice(1) });
    assert.deepEqual(reasons(judge(log)), [`1/0:${DocumentLoss.TakeFailed}`]);
  });

  test("a second take_issued for one webContents is a loss", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]]);
    log.take(1, 100, [["11", APP_ENTRY]]).flushDone();
    assert.deepEqual(reasons(judge(log)), [`1/0:${DocumentLoss.TakeRepeated}`]);
  });
});

function missingEnd(): never {
  throw new Error("the fixture wrote no exit marker");
}

function reduced(
  log: LaunchLog,
  edit?: (dir: string, checkout: string) => void
) {
  const checkout = fs.mkdtempSync(
    path.join(tmpdir(), "desktop-e2e-integrity-")
  );
  dirs.push(checkout);
  const dir = path.join(checkout, "raw", LAUNCH);
  writePreloadOutput(dir, log);
  fs.writeFileSync(
    path.join(dir, "launch.json"),
    JSON.stringify({ main: "taken", faultKnobs: {} })
  );
  const mainJs = pathToFileURL(
    path.join(checkout, "apps/desktop/dist/main/index.js")
  ).href;
  writeCoverageFile(dir, TAKE, [{ url: mainJs }]);
  edit?.(dir, checkout);
  return reduceLaunchDir(dir, checkout);
}

describe("PLN-2298 section 5.2: malformed coverage is a loss, never kept with its bad parts dropped", () => {
  test("a renderer take holding a function with no ranges makes the take unreadable and the document lost", () => {
    const record = reduced(cleanLaunch(), (dir) => {
      const file = path.join(dir, "renderer", "take-1.json");
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      data.result[0].functions.push({ functionName: "f" });
      fs.writeFileSync(file, JSON.stringify(data));
    });
    assert.ok(record.dropped.unreadable.includes("renderer/take-1.json"));
    assert.deepEqual(record.windows, []);
    assert.deepEqual(record.status.windowsFailed, [
      { window: 1, document: 0, reason: DocumentLoss.TakeFailed },
    ]);
  });

  test("main's take file with a malformed range is unreadable and main missing, never written", () => {
    const record = reduced(cleanLaunch(), (dir) => {
      const file = path.join(dir, "main", TAKE);
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      data.result[0].functions[1].ranges = [
        { startOffset: 10, endOffset: "x", count: 1 },
      ];
      fs.writeFileSync(file, JSON.stringify(data));
    });
    assert.ok(record.dropped.unreadable.includes(`main/${TAKE}`));
    assert.equal(record.status.processes?.main?.state, "missing");
  });
});

describe("PLN-2298 section 5.2: the drop counters follow its text", () => {
  test("otherScripts counts every discarded non-app script, a dead document's included; scripts counts each once", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .script(1, 100, "10", "node:internal/a", 5)
      .script(1, 100, "11", APP_ENTRY, 6);
    log
      .reload(1, 100)
      .document(1, 100, 7)
      .script(1, 100, "21", APP_ENTRY, 9, "h2");
    log
      .flushBegin()
      .take(1, 100, [
        ["10", "node:internal/a"],
        ["11", APP_ENTRY],
        ["21", APP_ENTRY],
      ])
      .flushDone();
    const record = reduced(log);
    assert.deepEqual(record.status.droppedLeftovers, [
      { window: 1, document: 0, scripts: 2 },
    ]);
    assert.equal(
      record.dropped.otherScripts,
      1,
      "the dead document's node: script"
    );
    assert.equal(
      record.dropped.appScripts,
      0,
      "a dead document's app script is a leftover, not an app drop"
    );
    assert.equal(record.dropped.scripts, 2, "each discarded take script once");
  });
});

describe("PLN-2298 section 4.2: the exit marker cannot be left stale by a failed post-exit write", () => {
  test("a navigation logged after exit, whole, is a listed document against a current marker", () => {
    const run = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 1 }],
      flushes: 1,
      navigateAfterExit: [1],
    });
    assert.equal(run.lines.at(-1)?.ev, "did_navigate");
    assert.equal(run.end?.lastSeq, run.lines.at(-1)?.seq);
    const out = judgedFromDisk(run.launchDir);
    assert.ok(out);
    assert.equal(out.documents.length, 2);
    assert.equal(out.documents[1]?.reason !== null, true);
  });

  test("a dropped post-exit navigation and a failed marker replacement leave no seal; the log is refused", () => {
    const run = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 1 }],
      flushes: 1,
      navigateAfterExit: [1],
      failPostExitAppends: [0],
      failMarkerWritesAfterExit: true,
    });
    assert.equal(
      run.lines.some(
        (l) =>
          l.ev === "did_navigate" &&
          l.seq > (run.lines.find((m) => m.ev === "main_exit")?.seq ?? 0)
      ),
      false
    );
    assert.equal(judgedFromDisk(run.launchDir), null);
  });

  test("a marker that cannot be removed before a post-exit append is reported writeFailed; the log is refused", () => {
    const run = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 1 }],
      flushes: 1,
      navigateAfterExit: [1],
      failMarkerUnlinkAfterExit: true,
    });
    assert.equal(run.end?.writeFailed, true);
    assert.equal(judgedFromDisk(run.launchDir), null);
  });
});

describe("Re-entrant logging: code run inside log() leaves the log in seq order, every line once", () => {
  function wholeness(run: PreloadRun): string[] {
    const seqs = run.lines.map((l) => l.seq);
    const problems: string[] = [];
    if (seqs.some((s, i) => s !== i)) {
      problems.push(`seq order ${seqs.join(" ")}`);
    }
    if (run.end?.lastSeq !== run.lines.length - 1) {
      problems.push(`sealed ${run.end?.lastSeq} for ${run.lines.length} lines`);
    }
    if (run.end?.writeFailed !== false) {
      problems.push("writeFailed");
    }
    if (run.driver.appends !== run.lines.length) {
      problems.push(`${run.driver.appends} appends`);
    }
    return problems;
  }

  function coverage(out: Judgement): string[] {
    return out.documents.flatMap((d) =>
      d.scripts.map(
        (s) =>
          `${d.window}/${d.document} ${s.scriptId} ${s.url} ${JSON.stringify(s.functions.map((f) => f.ranges))}`
      )
    );
  }
  const ENTRY_RANGES = `${APP_ENTRY} [[{"startOffset":0,"endOffset":9,"count":1}]]`;

  function judgedRun(run: PreloadRun): Judgement {
    const out = judgedFromDisk(run.launchDir);
    if (out === null) {
      throw new Error("the log was refused");
    }
    return out;
  }

  const index = (run: PreloadRun, ev: string, nth = 0) =>
    run.lines.map((l, i) => (l.ev === ev ? i : -1)).filter((i) => i >= 0)[
      nth
    ] ?? -1;

  const inRun = [
    [
      "stringify",
      "while the build script's line is stringified (its seq taken)",
      1,
    ],
    ["clock", "at the build script's clock read (before its seq is taken)", -1],
    ["append", "inside the build script's append", 1],
  ] as const;
  for (const [at, where, offset] of inRun) {
    test(`the flush plan run ${where}: the log is in seq order and the document is written with its coverage`, () => {
      const run = runPreload(tempRoot(), {
        windows: [{ id: 1, navigations: 1, live: true }],
        flushes: 1,
        reenter: { at },
      });
      assert.deepEqual(run.driver.reentered, [at]);
      assert.deepEqual(wholeness(run), []);
      assert.equal(run.lines[index(run, "script") + offset]?.ev, "flush_plan");
      assert.equal(run.lines.filter((l) => l.ev === "flush_plan").length, 2);
      const out = judgedRun(run);
      assert.deepEqual(reasons(out), ["1/0:written"]);
      assert.deepEqual(coverage(out), [`1/0 1 ${ENTRY_RANGES}`]);
    });
  }

  test("the whole flush run while the build script's line is stringified: one flush, one take, in seq order, the document written", () => {
    const run = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 1, live: true }],
      flushes: 1,
      reenter: { at: "stringify", call: "flush" },
    });
    assert.deepEqual(run.driver.reentered, ["stringify"]);
    assert.deepEqual(wholeness(run), []);
    const count = (ev: string) => run.lines.filter((l) => l.ev === ev).length;
    assert.deepEqual(
      [count("flush_begin"), count("take_issued"), count("flush_done")],
      [1, 1, 1]
    );
    assert.equal(index(run, "take_issued") > index(run, "script"), true);
    assert.equal(run.driver.takeCommands.length, 1);
    const out = judgedRun(run);
    assert.deepEqual(reasons(out), ["1/0:written"]);
    assert.deepEqual(coverage(out), [`1/0 1 ${ENTRY_RANGES}`]);
  });

  test("the whole flush inside a reload's did_navigate line: the old document replaced, the new one committed_after_take, nothing written", () => {
    const run = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 2, live: true }],
      flushes: 1,
      reenter: { at: "clock", on: "navigate", call: "flush" },
    });
    assert.deepEqual(run.driver.reentered, ["clock"]);
    assert.deepEqual(wholeness(run), []);
    assert.equal(
      index(run, "take_issued") < index(run, "did_navigate", 1),
      true
    );
    assert.equal(
      index(run, "did_navigate", 1) < index(run, "take_result"),
      true
    );
    const out = judgedRun(run);
    assert.deepEqual(reasons(out), [
      `1/0:${DocumentLoss.Replaced}`,
      `1/1:${DocumentLoss.CommittedAfterTake}`,
    ]);
    assert.deepEqual(coverage(out), []);
  });

  for (const [end, reason] of [
    ["gone", DocumentLoss.Crashed],
    ["destroyed", DocumentLoss.ClosedBeforeApp],
  ] as const) {
    test(`the whole flush inside a ${end} line: no take is sent, the document is ${reason}`, () => {
      const run = runPreload(tempRoot(), {
        windows: [{ id: 1, navigations: 1, live: true, end }],
        flushes: 1,
        reenter: { at: "clock", on: end, call: "flush" },
      });
      assert.deepEqual(run.driver.reentered, ["clock"]);
      assert.deepEqual(wholeness(run), []);
      assert.equal(index(run, "flush_begin") < index(run, end), true);
      assert.equal(index(run, "take_issued"), -1);
      assert.deepEqual(run.driver.takeCommands, []);
      assert.deepEqual(reasons(judgedRun(run)), [`1/0:${reason}`]);
    });
  }

  test("the whole flush inside the acked line: the take follows the real ack, the document is written with its coverage", () => {
    const run = runPreload(tempRoot(), {
      windows: [
        { id: 1, navigations: 1, live: true, ackAfterNavigation: true },
      ],
      flushes: 1,
      reenter: { at: "clock", on: "acked", call: "flush" },
    });
    assert.deepEqual(run.driver.reentered, ["clock"]);
    assert.deepEqual(wholeness(run), []);
    assert.equal(index(run, "take_issued") < index(run, "acked"), true);
    const out = judgedRun(run);
    assert.deepEqual(reasons(out), ["1/0:written"]);
    assert.deepEqual(coverage(out), [`1/0 1 ${ENTRY_RANGES}`]);
  });

  for (const [at, where, order] of [
    ["unseal", "the seal's removal", ["flush_plan", "did_navigate"]],
    ["reseal", "the seal's rewrite", ["did_navigate", "flush_plan"]],
  ] as const) {
    test(`after exit, the flush plan run inside ${where}: both post-exit lines in order under a current seal, judged`, () => {
      const run = runPreload(tempRoot(), {
        windows: [{ id: 1, navigations: 1, live: true }],
        flushes: 1,
        navigateAfterExit: [1],
        reenter: { at },
      });
      assert.deepEqual(run.driver.reentered, [at]);
      assert.deepEqual(wholeness(run), []);
      const exit = index(run, "main_exit");
      assert.deepEqual(
        run.lines.slice(exit + 1).map((l) => l.ev),
        [...order]
      );
      const out = judgedRun(run);
      assert.deepEqual(coverage(out), [`1/0 1 ${ENTRY_RANGES}`]);
    });
  }

  test("terminated while a post-exit line is numbered but not appended: no matching seal is left, the snapshot is refused", () => {
    const run = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 1, live: true }],
      flushes: 1,
      navigateAfterExit: [1],
      reenter: { at: "exitStringify", call: "none", snapshot: "now" },
    });
    assert.deepEqual(run.driver.reentered, ["exitStringify"]);
    assert.ok(run.snapshotDir);
    assert.equal(judgedFromDisk(run.snapshotDir), null);
    assert.deepEqual(wholeness(run), [], "the run itself, not terminated");
  });

  test("terminated after a seal written while a nested post-exit line was numbered: that seal does not match, the snapshot is refused", () => {
    const run = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 1, live: true }],
      flushes: 1,
      navigateAfterExit: [1],
      reenter: { at: "reseal", call: "navigate", snapshot: "afterSeal" },
    });
    assert.deepEqual(run.driver.reentered, ["reseal"]);
    assert.ok(run.snapshotDir);
    assert.equal(judgedFromDisk(run.snapshotDir), null);
    assert.deepEqual(wholeness(run), [], "the run itself, not terminated");
    const exit = index(run, "main_exit");
    assert.deepEqual(
      run.lines.slice(exit + 1).map((l) => l.ev),
      ["did_navigate", "did_navigate"]
    );
  });

  test("a post-exit call nested inside another's seal removal does not seal: terminated before the outer line is appended, the snapshot is refused", () => {
    const run = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 1, live: true }],
      flushes: 1,
      navigateAfterExit: [1],
      reenter: { at: "unseal", snapshot: "atNextAppend" },
    });
    assert.deepEqual(run.driver.reentered, ["unseal"]);
    assert.ok(run.snapshotDir);
    assert.equal(judgedFromDisk(run.snapshotDir), null);
    assert.deepEqual(wholeness(run), [], "the run itself, not terminated");
  });

  test("an append that fails around a re-entry leaves its seq as the one gap, is never retried, and the log is refused", () => {
    const run = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 1, live: true }],
      flushes: 1,
      reenter: { at: "append", failOuter: true },
    });
    assert.deepEqual(run.driver.reentered, ["append"]);
    const seqs = run.lines.map((l) => l.seq);
    const last = run.end?.lastSeq ?? -1;
    const missing = Array.from({ length: last + 1 }, (_v, i) => i).filter(
      (s) => !seqs.includes(s)
    );
    assert.equal(missing.length, 1, seqs.join(" "));
    const [gap = -1] = missing;
    assert.deepEqual(
      seqs,
      [...seqs].sort((a, b) => a - b),
      "still in seq order"
    );
    assert.equal(run.lines[gap]?.ev, "flush_plan");
    assert.equal(run.lines[gap]?.seq, gap + 1);
    assert.equal(
      index(run, "script"),
      -1,
      "the failed line was the build script's"
    );
    assert.equal(run.driver.appends, last + 1, "each seq attempted once");
    assert.equal(run.end?.writeFailed, true);
    assert.equal(judgedFromDisk(run.launchDir), null);
  });

  test("a line that cannot be stringified is a failed append: its seq is a gap, writeFailed is sealed, the log is refused", () => {
    const run = runPreload(tempRoot(), {
      windows: [{ id: 1, navigations: 1, live: true }],
      flushes: 1,
      unbuildableScript: true,
    });
    const seqs = run.lines.map((l) => l.seq);
    const last = run.end?.lastSeq ?? -1;
    assert.equal(index(run, "script"), -1, "the build script's line is lost");
    assert.equal(seqs.length, last, "one line missing");
    assert.equal(run.driver.appends, last, "never appended, never retried");
    assert.equal(run.end?.writeFailed, true);
    assert.equal(judgedFromDisk(run.launchDir), null);
  });
});

function tempRoot(): string {
  const dir = fs.mkdtempSync(
    path.join(tmpdir(), "desktop-e2e-integrity-stub-")
  );
  dirs.push(dir);
  return dir;
}

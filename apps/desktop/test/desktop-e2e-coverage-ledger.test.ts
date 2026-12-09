import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  APP_CHUNK,
  APP_ENTRY,
  APP_PAGE,
  cleanLaunch,
  LaunchLog,
  PRELOAD,
} from "./desktop-e2e-coverage-ledger.test-fixtures.js";
import {
  DocumentLoss,
  type Judgement,
  judgeLaunch,
  START_CAP_MS,
} from "./e2e/helpers/desktop-e2e-coverage-ledger.js";

const BLANK = "about:blank";
const SUB = "SUBFRAME";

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

function entryUrls(out: Judgement, window: number, document: number): string[] {
  const doc = out.documents.find(
    (d) => d.window === window && d.document === document
  );
  return (doc?.scripts ?? []).map((s) => s.url).sort();
}

describe("instrument 3 judge, the first document and attribution", () => {
  test("L1 a clean first document is written with exactly its own scripts and their parsed hashes", () => {
    const out = judge(cleanLaunch());
    assert.deepEqual(reasons(out), ["1/0:written"]);
    assert.deepEqual(
      entryUrls(out, 1, 0),
      [APP_ENTRY, APP_CHUNK, "node:internal/x", PRELOAD].sort()
    );
    const entry = out.documents[0]?.scripts.find((s) => s.url === APP_ENTRY);
    assert.equal(entry?.sha256, `h-${APP_ENTRY}`);
    assert.deepEqual(out.leftovers, []);
    assert.deepEqual(out.notKept, { app: 0, other: 0 });
    assert.equal(out.mainPid, 4242);
  });

  test("L2 a log naming another launch, or holding two preload starts, is refused", () => {
    assert.equal(
      judgeLaunch({ ...cleanLaunch().input(), launch: "other" }),
      null
    );
    const twice = cleanLaunch();
    twice.events.push(twice.events[0] as (typeof twice.events)[number]);
    assert.equal(judgeLaunch(twice.input()), null);
  });

  test("N22 a webContents that never committed has no ledger entry and is never taken", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .window(2);
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), ["1/0:written"]);
  });

  test("N3 a reload replaces the old document; its scripts in the final take are leftovers, never in the new entry", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .script(1, 100, "14", "app://renderer/main_window/tail.js", 6);
    log
      .reload(1, 100)
      .document(1, 100, 7)
      .script(1, 100, "21", APP_ENTRY, 9, "h2");
    log
      .flushBegin()
      .take(1, 100, [
        ["11", APP_ENTRY],
        ["14", "app://renderer/main_window/tail.js"],
        ["21", APP_ENTRY],
      ])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), ["1/0:replaced", "1/1:written"]);
    assert.deepEqual(entryUrls(out, 1, 1), [APP_ENTRY]);
    assert.equal(out.documents[1]?.scripts[0]?.scriptId, "21");
    assert.deepEqual(out.leftovers, [{ window: 1, document: 0, scripts: 2 }]);
    assert.deepEqual(out.notKept, { app: 0, other: 0 });
  });

  test("N1 an outside document between app documents is replaced like any other; the last app document is written", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .reload(1, 100)
      .document(1, 100, 7)
      .reload(1, 100, BLANK)
      .document(1, 100, 10);
    log.reload(1, 100).document(1, 100, 13).script(1, 100, "31", APP_ENTRY, 15);
    log
      .flushBegin()
      .take(1, 100, [["31", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      "1/0:replaced",
      "1/1:replaced",
      "1/2:replaced",
      "1/3:written",
    ]);
  });

  test("N8 a navigation superseded before it commits leaves one document with exact scripts", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log.startNav(1, 100, "app://renderer/main_window/other.html");
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), ["1/0:written"]);
  });

  test("N4 an in-page navigation is one document whose pageUrl moves", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .script(1, 100, "11", APP_ENTRY, 6)
      .inPage(1, 100, `${APP_PAGE}#/x`)
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), ["1/0:written"]);
    assert.equal(out.documents[0]?.pageUrl, `${APP_PAGE}#/x`);
    assert.equal(out.documents[0]?.url, APP_PAGE);
  });

  test("an unattributed script in the take (never parsed in the lifetime) loses the live document", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .flushBegin()
      .take(1, 100, [
        ["11", APP_ENTRY],
        ["99", APP_CHUNK],
      ])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), [`1/0:${DocumentLoss.UnattributedScript}`]);
    assert.deepEqual(out.notKept, { app: 2, other: 0 });
  });
});

describe("instrument 3 judge, contexts and worlds (N17)", () => {
  const orders: [string, (log: LaunchLog) => LaunchLog][] = [
    ["real app: utility, isolated, default", (l) => l.document(1, 100, 4)],
    [
      "synth: isolated, default",
      (l) => l.ctx(1, 100, 2, { isDefault: false }).ctx(1, 100, 1),
    ],
    [
      "default first",
      (l) => l.ctx(1, 100, 1).ctx(1, 100, 2, { isDefault: false }),
    ],
  ];
  for (const [name, worlds] of orders) {
    test(`N17 ${name} groups into the same one document`, () => {
      const log = worlds(new LaunchLog().window(1).nav(1, 100)).acked(1, 100);
      const isolated = log.events.find(
        (e) => e.ev === "ctx_created" && !e.isDefault
      );
      const id = isolated?.ev === "ctx_created" ? isolated.id : 0;
      log
        .script(1, 100, "10", PRELOAD, id)
        .flushBegin()
        .take(1, 100, [["10", PRELOAD]])
        .flushDone();
      const out = judge(log);
      assert.deepEqual(reasons(out), ["1/0:written"]);
      assert.deepEqual(entryUrls(out, 1, 0), [PRELOAD]);
    });
  }

  test("N17 an interval with worlds and no main-frame default context is context_unassigned", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .ctx(1, 100, 4, { isDefault: false })
      .acked(1, 100);
    log.flushBegin().take(1, 100, []).flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.ContextUnassigned}`,
    ]);
  });

  test("N17 two main-frame default contexts in one interval are context_unassigned", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .ctx(1, 100, 4)
      .ctx(1, 100, 5)
      .acked(1, 100);
    log.flushBegin().take(1, 100, []).flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.ContextUnassigned}`,
    ]);
  });

  test("W8 a reload before any context: the first document is commit_without_context, the second written", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .reload(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.CommitWithoutContext}`,
      "1/1:written",
    ]);
  });

  test("contexts are never forgotten at a clear: a late report of a dead context still resolves to its document", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .clear(1, 100)
      .clear(1, 100)
      .nav(1, 100)
      .clear(1, 100);
    log.document(1, 100, 7).script(1, 100, "21", APP_ENTRY, 9, "h2");
    log
      .flushBegin()
      .take(1, 100, [
        ["11", APP_ENTRY],
        ["21", APP_ENTRY],
      ])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), ["1/0:replaced", "1/1:written"]);
    assert.deepEqual(out.leftovers, [{ window: 1, document: 0, scripts: 1 }]);
  });
});

describe("instrument 3 judge, identity rules (N19)", () => {
  test("N19 a context id created twice inside one lifetime is context_id_reused", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .ctx(1, 100, 6);
    log.flushBegin().take(1, 100, []).flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.ContextIdReused}`,
    ]);
  });

  test("N19 the same context id in two lifetimes of one pid, split by render-process-gone, is two contexts", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .ctx(1, 100, 1)
      .acked(1, 100)
      .gone(1);
    log.nav(1, 100).ctx(1, 100, 1).script(1, 100, "5", APP_ENTRY, 1);
    log
      .flushBegin()
      .take(1, 100, [["5", APP_ENTRY]])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), [
      `1/0:${DocumentLoss.Crashed}`,
      "1/1:written",
    ]);
    assert.deepEqual(entryUrls(out, 1, 1), [APP_ENTRY]);
  });

  test("N19 a scriptParsed whose context was never created is unresolved_context", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .script(1, 100, "11", APP_ENTRY, 77)
      .flushBegin()
      .take(1, 100, [])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.UnresolvedContext}`,
    ]);
  });

  test("N19 a second scriptParsed for one scriptId with another hash is script_identity_conflict", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .script(1, 100, "11", APP_ENTRY, 6, "other");
    log
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.ScriptIdentityConflict}`,
    ]);
  });

  test("N19 a later binding never overwrites an earlier one: the first scriptParsed holds", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log.script(1, 100, "11", APP_ENTRY, 6).script(1, 100, "11", APP_CHUNK, 6);
    log
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.ScriptIdentityConflict}`,
    ]);
  });

  test("N19 a take whose result names another url than its scriptParsed is script_identity_conflict", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .flushBegin()
      .take(1, 100, [["11", APP_CHUNK]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.ScriptIdentityConflict}`,
    ]);
  });

  test("N19 an event tagged pid 0 is pid_unknown", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .clear(1, 0);
    log.flushBegin().take(1, 100, []).flushDone();
    assert.deepEqual(reasons(judge(log)), [`1/0:${DocumentLoss.PidUnknown}`]);
  });

  test("N19 a take whose pid changed between issue and result is take_raced_navigation", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log.flushBegin().takeIssued(1, 100).takeResult(1, 100, [], 101).flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.TakeRacedNavigation}`,
    ]);
  });

  test("N19 a cross-site swap without render-process-gone starts a new lifetime; ids restart at 1", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .ctx(1, 100, 1)
      .acked(1, 100);
    log
      .script(1, 100, "5", APP_ENTRY, 1)
      .clear(1, 100)
      .nav(1, 200, "app2://other/index.html")
      .clear(1, 200);
    log.ctx(1, 200, 1).script(1, 200, "5", "app2://other/main.js", 1);
    log
      .flushBegin()
      .take(1, 200, [["5", "app2://other/main.js"]])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), ["1/0:replaced", "1/1:written"]);
    assert.deepEqual(entryUrls(out, 1, 1), ["app2://other/main.js"]);
  });

  test("a take whose result pid differs from its issue lifetime is never resolved through either lifetime", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .ctx(1, 100, 1)
      .acked(1, 100)
      .script(1, 100, "5", APP_ENTRY, 1);
    log
      .flushBegin()
      .takeIssued(1, 100)
      .nav(1, 200)
      .ctx(1, 200, 1)
      .script(1, 200, "5", APP_CHUNK, 1);
    log.takeResult(1, 100, [["5", APP_ENTRY]], 200).flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), [
      `1/0:${DocumentLoss.TakeRacedNavigation}`,
      `1/1:${DocumentLoss.CommittedAfterTake}`,
    ]);
    assert.deepEqual(out.leftovers, []);
    assert.deepEqual(out.notKept, { app: 1, other: 0 });
  });
});

describe("instrument 3 judge, processes shared, subframes, crashes (N5, N6, N15, N21)", () => {
  test("N5 a window.open child sharing the parent's renderer loses both webContents' documents", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log.window(2).nav(2, 100).ctx(2, 100, 20).acked(2, 100);
    log.flushBegin().take(1, 100, []).take(2, 100, []).flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.SharedProcess}`,
      `2/0:${DocumentLoss.SharedProcess}`,
    ]);
  });

  test("N15 a sharing child destroyed before flush still loses the parent from the first shared moment", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log.window(2).nav(2, 100).ctx(2, 100, 20).acked(2, 100).destroyed(2);
    log.flushBegin().take(1, 100, []).flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.SharedProcess}`,
      `2/0:${DocumentLoss.SharedProcess}`,
    ]);
  });

  test("two windows in their own renderers are not shared, even when one pid is reused after the other's destruction", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .ctx(1, 100, 1)
      .acked(1, 100)
      .destroyed(1);
    log
      .window(2)
      .nav(2, 100)
      .ctx(2, 100, 1)
      .acked(2, 100)
      .script(2, 100, "3", APP_ENTRY, 1);
    log
      .flushBegin()
      .take(2, 100, [["3", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.ClosedBeforeApp}`,
      "2/0:written",
    ]);
  });

  test("N6 a subframe that parsed a build script loses the main document live then, even after the frame is gone", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log.ctx(1, 100, 9, { frameId: SUB }).script(1, 100, "30", APP_CHUNK, 9);
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.SubframeBuildScript}`,
    ]);
  });

  test("N6 an about:blank subframe parsing only empty-url scripts changes nothing", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log.ctx(1, 100, 9, { frameId: SUB }).script(1, 100, "30", "", 9);
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .flushBegin()
      .take(1, 100, [
        ["11", APP_ENTRY],
        ["30", ""],
      ])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), ["1/0:written"]);
    assert.deepEqual(out.notKept, { app: 0, other: 1 });
  });

  test("N21 crash then reload: crashed, the pre-commit interval's scripts are the crashed document's leftovers", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .gone(1);
    log
      .clear(1, 200)
      .ctx(1, 200, 2, { isDefault: false })
      .ctx(1, 200, 1)
      .script(1, 200, "1", PRELOAD, 2);
    log
      .nav(1, 200)
      .clear(1, 200)
      .ctx(1, 200, 3)
      .ctx(1, 200, 4, { isDefault: false });
    log
      .script(1, 200, "7", APP_ENTRY, 3)
      .flushBegin()
      .take(1, 200, [
        ["1", PRELOAD],
        ["7", APP_ENTRY],
      ])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), [
      `1/0:${DocumentLoss.Crashed}`,
      "1/1:written",
    ]);
    assert.deepEqual(out.leftovers, [{ window: 1, document: 0, scripts: 1 }]);
    assert.deepEqual(entryUrls(out, 1, 1), [APP_ENTRY]);
  });

  test("a pre-commit context in a webContents' first lifetime is precommit_unattributed", () => {
    const log = new LaunchLog()
      .window(1)
      .ctx(1, 100, 1)
      .nav(1, 100)
      .clear(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log.flushBegin().take(1, 100, []).flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.PrecommitUnattributed}`,
    ]);
  });

  test("W14 a crash with no reload: crashed, and the webContents is not taken", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .gone(1);
    log.flushBegin().flushDone();
    assert.deepEqual(reasons(judge(log)), [`1/0:${DocumentLoss.Crashed}`]);
  });
});

describe("instrument 3 judge, attach, start, close, detach and takes", () => {
  test("W3 an attach that fails loses every document of that webContents", () => {
    const log = new LaunchLog().attachFailed(1).nav(1, 100).reload(1, 100);
    log.flushBegin().flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.AttachFailed}`,
      `1/1:${DocumentLoss.AttachFailed}`,
    ]);
  });

  test("W4 a rejected start loses every document; so does an ack past the start cap or none at all", () => {
    const rejected = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .startFailed(1)
      .flushBegin()
      .flushDone();
    assert.deepEqual(reasons(judge(rejected)), [
      `1/0:${DocumentLoss.StartFailed}`,
    ]);
    const late = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .wait(START_CAP_MS + 1)
      .acked(1, 100);
    late.flushBegin().take(1, 100, []).flushDone();
    assert.deepEqual(reasons(judge(late)), [`1/0:${DocumentLoss.StartFailed}`]);
    const never = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .flushBegin()
      .flushDone();
    assert.deepEqual(reasons(judge(never)), [
      `1/0:${DocumentLoss.StartFailed}`,
    ]);
  });

  test("N7 a window that loads long after its creation: the start cap runs from the first commit", () => {
    const log = new LaunchLog()
      .window(1)
      .wait(3000)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .script(1, 100, "11", APP_ENTRY, 6)
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), ["1/0:written"]);
  });

  test("W6 a window destroyed before the flush is closed_before_app, never an entry", () => {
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

  test("W12 a recreated window: the old one closed_before_app, the new one written", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .destroyed(1);
    log
      .window(2)
      .nav(2, 200)
      .document(2, 200, 4)
      .acked(2, 200)
      .script(2, 200, "3", APP_ENTRY, 6);
    log
      .flushBegin()
      .take(2, 200, [["3", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.ClosedBeforeApp}`,
      "2/0:written",
    ]);
  });

  test("a close and destroy AFTER the take (the harness quitting) changes nothing", () => {
    const log = cleanLaunch().close(1).destroyed(1).detach(1);
    assert.deepEqual(reasons(judge(log)), ["1/0:written"]);
  });

  test("W5 a detach before the take loses the live document and every later one", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .detach(1);
    log.reload(1, 100).flushBegin().flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.Detached}`,
      `1/1:${DocumentLoss.Detached}`,
    ]);
  });

  test("W6 a window's own destruction detaches its debugger first: still closed_before_app, never detached", () => {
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

  test("W6 D1b a close logged between the detach and destroyed still reads closed_before_app", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log.window(2).nav(2, 200).ctx(2, 200, 1).acked(2, 200).detach(2).close(2);
    log
      .destroyed(2)
      .script(1, 100, "11", APP_ENTRY, 6)
      .flushBegin()
      .take(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      "1/0:written",
      `2/0:${DocumentLoss.ClosedBeforeApp}`,
    ]);
  });

  test("N23 with no flush, windows destroyed at quit (detach then destroyed) still read flush_not_run", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .detach(1)
      .destroyed(1);
    assert.deepEqual(reasons(judge(log)), [`1/0:${DocumentLoss.FlushNotRun}`]);
  });

  test("N16 cross-site: a take answered by the new renderer process resolves nothing and is take_raced_navigation", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .ctx(1, 100, 1)
      .acked(1, 100)
      .script(1, 100, "4", "node:internal/a", 1);
    log
      .flushBegin()
      .takeIssued(1, 100)
      .clear(1, 100)
      .nav(1, 200, "app2://other/index.html")
      .clear(1, 200)
      .ctx(1, 200, 1);
    log.takeResult(1, 100, [["4", "node:internal/a"]], 200).flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), [
      `1/0:${DocumentLoss.TakeRacedNavigation}`,
      `1/1:${DocumentLoss.CommittedAfterTake}`,
    ]);
    assert.deepEqual(out.leftovers, []);
    assert.deepEqual(out.notKept, { app: 0, other: 1 });
  });

  test("N24 a take past its cap is take_timeout", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    log
      .flushBegin()
      .takeIssued(1, 100, 1560, 1)
      .takeTimeout(1, 100, 1560)
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [`1/0:${DocumentLoss.TakeTimeout}`]);
  });

  test("a take that failed, or whose raw file is missing, is take_failed", () => {
    const failed = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100);
    failed.flushBegin().takeIssued(1, 100).takeFailed(1, 100).flushDone();
    assert.deepEqual(reasons(judge(failed)), [
      `1/0:${DocumentLoss.TakeFailed}`,
    ]);
    const missing = cleanLaunch();
    missing.takes.clear();
    assert.deepEqual(reasons(judge(missing)), [
      `1/0:${DocumentLoss.TakeFailed}`,
    ]);
  });

  test("a live, acked webContents the flush never took is take_failed", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .flushBegin()
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [`1/0:${DocumentLoss.TakeFailed}`]);
  });

  test("N9 a navigation between the take's issue and its result is take_raced_navigation for the live document", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .script(1, 100, "11", APP_ENTRY, 6);
    log
      .flushBegin()
      .takeIssued(1, 100)
      .clear(1, 100)
      .takeResult(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.TakeRacedNavigation}`,
    ]);
  });

  test("N16 a reload while the take is pending: the old document's scripts resolve to it and are dropped", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .script(1, 100, "11", APP_ENTRY, 6);
    log.flushBegin().takeIssued(1, 100).reload(1, 100).document(1, 100, 7);
    log.takeResult(1, 100, [["11", APP_ENTRY]]).flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), [
      "1/0:replaced",
      `1/1:${DocumentLoss.CommittedAfterTake}`,
    ]);
    assert.deepEqual(out.leftovers, [{ window: 1, document: 0, scripts: 1 }]);
  });

  test("N9 a clear between the take's issue and its result is take_raced_navigation; its scripts are counted, not kept", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .script(1, 100, "11", APP_ENTRY, 6);
    log
      .flushBegin()
      .takeIssued(1, 100)
      .clear(1, 100)
      .takeResult(1, 100, [["11", APP_ENTRY]])
      .flushDone();
    const out = judge(log);
    assert.deepEqual(reasons(out), [`1/0:${DocumentLoss.TakeRacedNavigation}`]);
    assert.deepEqual(out.notKept, { app: 1, other: 0 });
  });

  test("N23 with no flush marker every committed document is flush_not_run", () => {
    const log = new LaunchLog()
      .window(1)
      .nav(1, 100)
      .document(1, 100, 4)
      .acked(1, 100)
      .reload(1, 100)
      .document(1, 100, 7);
    assert.deepEqual(reasons(judge(log)), [
      `1/0:${DocumentLoss.FlushNotRun}`,
      `1/1:${DocumentLoss.FlushNotRun}`,
    ]);
  });

  test("a document committed after its take returned: the taken one is written (final tail), the new one listed", () => {
    const log = cleanLaunch().reload(1, 100).document(1, 100, 7);
    assert.deepEqual(reasons(judge(log)), [
      "1/0:written",
      `1/1:${DocumentLoss.CommittedAfterTake}`,
    ]);
  });
});

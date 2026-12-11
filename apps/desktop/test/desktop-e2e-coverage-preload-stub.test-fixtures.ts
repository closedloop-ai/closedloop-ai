import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  isBuildUrl,
  LAUNCH,
} from "./desktop-e2e-coverage-ledger.test-fixtures.js";
import {
  type Judgement,
  judgeLaunch,
} from "./e2e/helpers/desktop-e2e-coverage-ledger.js";
import {
  EVENTS_FILE,
  LOG_END_FILE,
  readLaunchLedger,
} from "./e2e/helpers/desktop-e2e-coverage-ledger-events.js";
import { CHECKOUT_ROOT } from "./e2e/helpers/desktop-e2e-coverage-reduce.js";

const PRELOAD_FILE = path.join(
  CHECKOUT_ROOT,
  "apps/desktop/test/e2e/helpers/desktop-e2e-coverage-main-preload.cjs"
);
const DRIVER = `"use strict";
const Module = require("node:module");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const [preloadFile, outFile, scenarioJson] = process.argv.slice(2);
const scenario = JSON.parse(scenarioJson);
const realAppend = fs.appendFileSync;
const realWrite = fs.writeFileSync;
const realRm = fs.rmSync;
const realRename = fs.renameSync;
let appends = 0;
let postExitAppends = 0;
let exiting = false;
const isMarker = (file) => String(file).includes("log-end");
/**
 * Re-entry: an inspector interrupt runs evaluated code inside whatever main is
 * running. Once armed, the next hook named by scenario.reenter.at runs the
 * flush plan, the whole flush or a navigation right there, nested in the
 * preload's code, or snapshots what is on disk there (a main terminated at
 * that point), now or once the seal next lands.
 */
const reenter = scenario.reenter ?? null;
let armed = false;
let snapshotAtSeal = false;
let snapshotAtAppend = false;
const wcs = new Map();
function snapshot() {
  const launchDir = path.dirname(process.env.DESKTOP_E2E_COVERAGE_RENDERER_DIR);
  const to = path.join(path.dirname(launchDir), "snapshot", path.basename(launchDir));
  fs.cpSync(launchDir, to, { recursive: true });
  out.snapshots += 1;
}
function reenterAt(at) {
  if (!armed || reenter === null || reenter.at !== at) {
    return false;
  }
  armed = false;
  out.reentered.push(at);
  if (reenter.snapshot === "now") {
    snapshot();
  }
  if (reenter.call === "flush") {
    globalThis.__desktopE2eCoverageFlush();
  } else if (reenter.call === "navigate") {
    wcs.get(1)?.emit("did-navigate", {}, "app://renderer/main_window/index.html?nested");
  } else if (reenter.call !== "none") {
    globalThis.__desktopE2eCoverageFlushPlan();
  }
  snapshotAtSeal = reenter.snapshot === "afterSeal";
  snapshotAtAppend = reenter.snapshot === "atNextAppend";
  return true;
}
const realNow = performance.now.bind(performance);
/**
 * With scenario.mainTakeMs the clock stands still except inside main's take,
 * which advances it by that much, so a slow take is exact and costs no time.
 */
const frozenAt = scenario.mainTakeMs === undefined ? null : realNow();
let clockOffset = 0;
performance.now = () => {
  reenterAt("clock");
  return (frozenAt ?? realNow()) + clockOffset;
};
if (scenario.mainTakeMs !== undefined) {
  const realBuiltin = process.getBuiltinModule.bind(process);
  process.getBuiltinModule = (id) =>
    id === "node:v8"
      ? { takeCoverage: () => { clockOffset += scenario.mainTakeMs; } }
      : realBuiltin(id);
}
fs.appendFileSync = function appendWithFault(...args) {
  const n = appends;
  appends += 1;
  if (snapshotAtAppend) {
    snapshotAtAppend = false;
    snapshot();
  }
  if (reenterAt("append") && reenter.failOuter) {
    throw new Error("injected append failure around a re-entry");
  }
  if (n === scenario.failAppendAt) {
    throw new Error("injected append failure");
  }
  if (exiting) {
    const m = postExitAppends;
    postExitAppends += 1;
    if (m === scenario.killAtPostExitAppend) {
      process.kill(process.pid, "SIGKILL");
    }
    if ((scenario.failPostExitAppends ?? []).includes(m)) {
      throw new Error("injected post-exit append failure");
    }
  }
  return realAppend.apply(fs, args);
};
fs.writeFileSync = function writeWithFault(file, ...rest) {
  if (exiting && isMarker(file)) {
    reenterAt("reseal");
  }
  if (exiting && scenario.failMarkerWritesAfterExit && isMarker(file)) {
    throw new Error("injected marker write failure");
  }
  if (
    exiting &&
    scenario.failMarkerTmpWritesAfterExit &&
    isMarker(file) &&
    String(file).endsWith(".tmp")
  ) {
    throw new Error("injected marker replacement failure");
  }
  return realWrite.call(fs, file, ...rest);
};
fs.renameSync = function renameThenSnapshot(from, to) {
  const done = realRename.call(fs, from, to);
  if (snapshotAtSeal && isMarker(to)) {
    snapshotAtSeal = false;
    snapshot();
  }
  return done;
};
fs.rmSync = function rmWithFault(file, ...rest) {
  if (exiting && scenario.failMarkerUnlinkAfterExit && isMarker(file)) {
    throw new Error("injected marker unlink failure");
  }
  const done = realRm.call(fs, file, ...rest);
  if (exiting && isMarker(file)) {
    // Once the seal is gone, before the call that removed it takes its number.
    reenterAt("unseal");
  }
  return done;
};
const app = new EventEmitter();
app.getAppMetrics = () => [];
const utilityProcess = { fork: () => new EventEmitter() };
const realLoad = Module._load;
Module._load = function load(request, ...rest) {
  return request === "electron"
    ? { app, utilityProcess }
    : realLoad.call(this, request, ...rest);
};
const RESULT = [
  {
    scriptId: "1",
    url: "app://renderer/main_window/assets/index-xyz.js",
    functions: [
      { functionName: "", isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: 9, count: 1 }] },
    ],
  },
];
/** Live documents: what each webContents' renderer parsed so far, which its take returns. */
const parsed = new Map();
const APP_PAGE = "app://renderer/main_window/index.html";
const APP_ENTRY = "app://renderer/main_window/assets/index-xyz.js";
function fakeWc(id, throwOnListen, holdAck) {
  const wc = new EventEmitter();
  if (throwOnListen) {
    wc.on = () => {
      throw new Error("listener registration failed");
    };
  }
  wc.id = id;
  wc.getType = () => "window";
  wc.getOSProcessId = () => 100 + id;
  wc.isDestroyed = () => false;
  wc.debugger = new EventEmitter();
  wc.debugger.attach = () => undefined;
  wc.debugger.sendCommand = (method) => {
    out.commands.push({ wc: id, method, duringFlush: flushing });
    if (method === "Profiler.startPreciseCoverage" && holdAck) {
      return new Promise((resolve) => {
        wc.releaseAck = () => resolve({});
      });
    }
    if (method !== "Profiler.takePreciseCoverage") {
      return Promise.resolve({});
    }
    out.takeCommands.push({ wc: id, duringFlush: flushing });
    const live = parsed.get(id);
    if (live === undefined) {
      return Promise.resolve({ result: RESULT });
    }
    // The renderer answers with what it had parsed when the take was sent.
    const result = live.map((scriptId) => ({
      scriptId,
      url: APP_ENTRY,
      functions: [
        { functionName: "", isBlockCoverage: true, ranges: [{ startOffset: 0, endOffset: 9, count: 1 }] },
      ],
    }));
    return Promise.resolve({ result });
  };
  return wc;
}
function message(wc, method, params) {
  wc.debugger.emit("message", {}, method, params);
}
/** The hash of a document's build script: the first one's runs the stringify re-entry or cannot be stringified. */
function scriptHash(k) {
  if (k === 0 && scenario.unbuildableScript) {
    return {
      toJSON: () => {
        throw new Error("injected unbuildable line");
      },
    };
  }
  if (k === 0 && reenter?.at === "stringify") {
    return { toJSON: () => (reenterAt("stringify"), "h" + k) };
  }
  return "h" + k;
}
/**
 * One committed document in the real app's order (M18, M38): a navigation
 * after the first is a reload (its two clears around the commit); then
 * Playwright's utility world, Electron's isolated world and the default
 * context in the main frame, and one build script in the default context.
 */
function liveDocument(wc, k) {
  if (k > 0) {
    message(wc, "Runtime.executionContextsCleared", {});
  }
  wc.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url: APP_PAGE });
  armed = k === 1 && reenter?.on === "navigate";
  wc.emit("did-navigate", {}, APP_PAGE);
  armed = false;
  if (k > 0) {
    message(wc, "Runtime.executionContextsCleared", {});
  }
  const base = 3 * k;
  const ctx = (id, name, isDefault) =>
    message(wc, "Runtime.executionContextCreated", {
      context: {
        id,
        uniqueId: "u-" + id,
        origin: "app://renderer",
        name,
        auxData: { frameId: "MAINFRAME", isDefault, type: isDefault ? "default" : "isolated" },
      },
    });
  ctx(base + 1, "__playwright_utility_world_page", false);
  ctx(base + 2, "Electron Isolated Context", false);
  ctx(base + 3, "", true);
  const scriptId = String(k + 1);
  // Parsed in the renderer before main hears of it, so a take sent while main
  // handles this message already holds it.
  parsed.get(wc.id).push(scriptId);
  armed = k === 0 && reenter !== null && (reenter.on ?? "script") === "script" && ["stringify", "clock", "append"].includes(reenter.at);
  message(wc, "Debugger.scriptParsed", {
    scriptId,
    url: APP_ENTRY,
    executionContextId: base + 3,
    hash: scriptHash(k),
  });
  armed = false;
}
const out = { threw: [], flushMarkerBeforeFlush: null, takeCommands: [], commands: [], reentered: [], appends: 0, snapshots: 0 };
/** Set just before the flush plan: every take sent before it was sent outside the flush. */
let flushing = false;
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function main() {
  require(preloadFile);
  const flushFile = path.join(path.dirname(process.env.DESKTOP_E2E_COVERAGE_RENDERER_DIR), "flush.json");
  out.flushMarkerBeforeFlush = fs.existsSync(flushFile);
  for (const w of scenario.windows) {
    const wc = fakeWc(w.id, w.throwOnListen === true, w.ackAfterNavigation === true);
    wcs.set(w.id, wc);
    try {
      app.emit("web-contents-created", {}, wc);
    } catch (error) {
      out.threw.push(w.id + ": " + error.message);
      continue;
    }
    const win = new EventEmitter();
    win.webContents = wc;
    app.emit("browser-window-created", {}, win);
    await tick();
    if (w.live) {
      parsed.set(w.id, []);
    }
    for (let i = 0; i < (w.navigations ?? 0); i += 1) {
      if (w.live) {
        liveDocument(wc, i);
      } else {
        wc.emit("did-navigate", {}, "app://renderer/main_window/index.html");
      }
    }
    if (w.ackAfterNavigation) {
      armed = reenter?.on === "acked";
      wc.releaseAck();
      await Promise.resolve();
      await tick();
      armed = false;
    }
    if (w.end !== undefined) {
      armed = reenter?.on === w.end;
      if (w.end === "gone") {
        wc.emit("render-process-gone", {}, { reason: "crashed" });
      } else {
        wc.emit("destroyed");
      }
      armed = false;
    }
    if (w.close) {
      win.emit("close");
      await tick();
      if (w.waitAfterCloseMs !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, w.waitAfterCloseMs));
      }
    }
  }
  await tick();
  if (scenario.flushes > 0) {
    flushing = true;
    // As the close wrapper does: the plan, then the flush under the planned budget.
    const plan = globalThis.__desktopE2eCoverageFlushPlan();
    for (const { id, times } of scenario.navigateBetweenPlanAndFlush ?? []) {
      for (let i = 0; i < times; i += 1) {
        wcs.get(id)?.emit("did-navigate", {}, "app://renderer/main_window/index.html");
      }
    }
    const flushes = [];
    for (let i = 0; i < scenario.flushes; i += 1) {
      flushes.push(globalThis.__desktopE2eCoverageFlush(plan.budgetMs));
    }
    await Promise.all(flushes);
  }
  fs.writeFileSync(outFile, JSON.stringify(out));
  process.on("exit", () => {
    // The preload's own exit handler ran first (it was registered first) and
    // sealed the log; what follows is logged after exit.
    exiting = true;
    armed = reenter !== null && ["unseal", "reseal", "exitStringify"].includes(reenter.at);
    for (const id of scenario.navigateAfterExit ?? []) {
      // The exitStringify re-entry runs while this post-exit line is stringified.
      const url =
        reenter?.at === "exitStringify"
          ? { toJSON: () => (reenterAt("exitStringify"), "app://renderer/main_window/index.html") }
          : "app://renderer/main_window/index.html";
      wcs.get(id)?.emit("did-navigate", {}, url);
    }
    for (const id of scenario.destroyAfterExit ?? []) {
      wcs.get(id)?.emit("destroyed");
    }
    armed = false;
    out.appends = appends;
    realWrite.call(fs, outFile, JSON.stringify(out));
  });
  process.exit(0);
}
main();
`;

export type PreloadScenario = {
  windows: {
    id: number;
    navigations?: number;
    close?: boolean;
    waitAfterCloseMs?: number;
    throwOnListen?: boolean;
    live?: boolean;
    ackAfterNavigation?: boolean;
    end?: "gone" | "destroyed";
  }[];
  flushes: number;
  navigateBetweenPlanAndFlush?: { id: number; times: number }[];
  mainTakeMs?: number;
  reenter?: {
    at:
      | "stringify"
      | "clock"
      | "append"
      | "unseal"
      | "reseal"
      | "exitStringify";
    on?: "script" | "navigate" | "acked" | "gone" | "destroyed";
    call?: "plan" | "flush" | "navigate" | "none";
    snapshot?: "now" | "afterSeal" | "atNextAppend";
    failOuter?: boolean;
  };
  unbuildableScript?: boolean;
  failAppendAt?: number;
  destroyAfterExit?: number[];
  navigateAfterExit?: number[];
  failPostExitAppends?: number[];
  failMarkerWritesAfterExit?: boolean;
  failMarkerUnlinkAfterExit?: boolean;
  failMarkerTmpWritesAfterExit?: boolean;
  killAtPostExitAppend?: number;
};

export type PreloadRun = {
  launchDir: string;
  lines: { ev: string; seq: number; wc?: number; [key: string]: unknown }[];
  end: { lastSeq: number; writeFailed: boolean; launch: string } | null;
  driver: {
    threw: string[];
    flushMarkerBeforeFlush: boolean;
    takeCommands: { wc: number; duringFlush: boolean }[];
    commands: { wc: number; method: string; duringFlush: boolean }[];
    reentered: string[];
    appends: number;
  };
  snapshotDir: string | null;
};

export function runPreload(
  root: string,
  scenario: PreloadScenario
): PreloadRun {
  const launchDir = path.join(root, LAUNCH);
  const rendererDir = path.join(launchDir, "renderer");
  const driverFile = path.join(root, "driver.cjs");
  const outFile = path.join(root, "driver-out.json");
  fs.writeFileSync(driverFile, DRIVER);
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    DESKTOP_E2E_COVERAGE_RENDERER_DIR: rendererDir,
    DESKTOP_E2E_COVERAGE_LAUNCH: LAUNCH,
  };
  const run = spawnSync(
    process.execPath,
    [driverFile, PRELOAD_FILE, outFile, JSON.stringify(scenario)],
    { env, encoding: "utf8", timeout: 20_000 }
  );
  const killed =
    scenario.killAtPostExitAppend !== undefined && run.signal === "SIGKILL";
  if (run.status !== 0 && !killed) {
    throw new Error(`the preload driver failed: ${run.stderr}`);
  }
  const text = fs.readFileSync(path.join(rendererDir, EVENTS_FILE), "utf8");
  const endFile = path.join(rendererDir, LOG_END_FILE);
  return {
    launchDir,
    lines: text
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line)),
    end: readEnd(endFile),
    driver: JSON.parse(fs.readFileSync(outFile, "utf8")),
    snapshotDir: fs.existsSync(path.join(root, "snapshot", LAUNCH))
      ? path.join(root, "snapshot", LAUNCH)
      : null,
  };
}

function readEnd(endFile: string): PreloadRun["end"] {
  try {
    return JSON.parse(fs.readFileSync(endFile, "utf8"));
  } catch {
    return null;
  }
}

export function judgedFromDisk(launchDir: string): Judgement | null {
  const ledger = readLaunchLedger(launchDir);
  if (ledger.events === null) {
    throw new Error("the preload's event log does not parse");
  }
  return judgeLaunch({
    launch: LAUNCH,
    events: ledger.events,
    takes: ledger.takes,
    flush: ledger.flush,
    end: ledger.end,
    isBuildUrl,
  });
}

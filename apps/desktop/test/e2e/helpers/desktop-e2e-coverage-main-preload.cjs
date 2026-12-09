"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { app, utilityProcess } = require("electron");

const RENDERER_DIR = process.env.DESKTOP_E2E_COVERAGE_RENDERER_DIR;
const MAIN_DIR = process.env.NODE_V8_COVERAGE;
const LAUNCH = process.env.DESKTOP_E2E_COVERAGE_LAUNCH ?? null;
const LOG_FORMAT = "sa-e2e-cov-events-2";
const TAKE_FORMAT = "sa-e2e-cov-window-2";
const FLUSH_FORMAT = "sa-e2e-cov-flush-1";
const LOG_END_FORMAT = "sa-e2e-cov-log-end-1";
const MAIN_TAKE_CAP_MS = 2000;
const TAKE_BASE_CAP_MS = 1500;
const TAKE_CAP_PER_DEAD_DOCUMENT_MS = 60;
const TAKE_CAP_MAX_MS = 6000;
const COVERAGE_FILE = /^coverage-(\d+)-(\d+)-(\d+)\.json$/;
const NODE_SERVICE = "node.mojom.NodeService";

const knobs = readKnobs();
const ms = () => Math.round(performance.now() * 100) / 100;

function readKnobs() {
  const qualificationDir = process.env.DESKTOP_E2E_COVERAGE_QUALIFICATION_DIR;
  const raw = process.env.DESKTOP_E2E_COVERAGE_QUALIFICATION_KNOBS;
  if (!(qualificationDir && raw && RENDERER_DIR)) {
    return {};
  }
  const rel = path.relative(
    path.resolve(qualificationDir),
    path.resolve(RENDERER_DIR)
  );
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return { unreadable: raw.slice(0, 200) };
  }
}

function describe(error) {
  return error instanceof Error ? error.message : String(error);
}

const logFile = RENDERER_DIR ? path.join(RENDERER_DIR, "events.jsonl") : null;
const logEndFile = RENDERER_DIR
  ? path.join(RENDERER_DIR, "log-end.json")
  : null;
let seq = 0;
let writeFailed = false;
let exited = false;
const pending = new Map();
let nextAppend = 0;
let appending = false;
let inFlight = 0;

function log(ev, fields) {
  if (logFile === null) {
    return seq++;
  }
  inFlight += 1;
  try {
    if (exited) {
      unsealLogEnd();
    }
    const at = ms();
    const n = seq++;
    let line = null;
    try {
      line = `${JSON.stringify({ ev, seq: n, ms: at, ...fields })}\n`;
    } catch {}
    pending.set(n, line);
    drainLog();
    if (exited && inFlight === 1) {
      sealLogEnd();
    }
    return n;
  } finally {
    inFlight -= 1;
  }
}

function drainLog() {
  while (!appending && pending.has(nextAppend)) {
    appending = true;
    try {
      while (pending.has(nextAppend)) {
        const line = pending.get(nextAppend);
        pending.delete(nextAppend);
        nextAppend += 1;
        appendLine(line);
      }
    } finally {
      appending = false;
    }
  }
}

function appendLine(line) {
  try {
    if (line === null) {
      throw new Error("the line could not be built");
    }
    fs.appendFileSync(logFile, line);
  } catch {
    writeFailed = true;
  }
}

function sealLogEnd() {
  let sealed;
  do {
    sealed = seq;
    if (nextAppend !== sealed) {
      return;
    }
    writeLogEnd();
  } while (seq !== sealed);
}

function writeLogEnd() {
  try {
    writeJson(logEndFile, {
      format: LOG_END_FORMAT,
      launch: LAUNCH,
      lastSeq: seq - 1,
      writeFailed,
    });
  } catch {}
}

function unsealLogEnd() {
  try {
    fs.rmSync(logEndFile, { force: true });
  } catch {
    writeFailed = true;
    try {
      fs.writeFileSync(logEndFile, "unsealed");
    } catch {}
  }
}

function writeJson(file, data) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
  fs.renameSync(`${file}.tmp`, file);
}

if (RENDERER_DIR) {
  fs.mkdirSync(RENDERER_DIR, { recursive: true });
  log("preload_start", {
    format: LOG_FORMAT,
    launch: LAUNCH,
    pid: process.pid,
    knobs,
  });
  installCensus();
  app.on("web-contents-created", (_event, wc) => {
    try {
      track(wc);
    } catch (error) {
      log("track_failed", { wc: wc.id, e: describe(error) });
    }
  });
  app.on("browser-window-created", (_event, win) => watchClose(win));
  process.on("exit", (code) => {
    exited = true;
    log("main_exit", { code });
  });
  globalThis.__desktopE2eCoverageFlushPlan = flushPlan;
  let flushing = null;
  globalThis.__desktopE2eCoverageFlush = (plannedMs) => {
    flushing ??= flush(plannedMs);
    return flushing;
  };
}

function installCensus() {
  const realFork = utilityProcess.fork.bind(utilityProcess);
  utilityProcess.fork = function forkWithCensus(modulePath, args, options) {
    const child = realFork(modulePath, args, options);
    const meta = {
      module: path.basename(String(modulePath)),
      serviceName: options?.serviceName ?? null,
    };
    log("utility_fork", meta);
    child.on("spawn", () =>
      log("utility_spawn", { ...meta, childPid: child.pid ?? null })
    );
    child.on("exit", (code) =>
      log("utility_exit", { ...meta, childPid: child.pid ?? null, code })
    );
    const realKill = child.kill.bind(child);
    child.kill = function killWithCensus() {
      log("utility_kill", { ...meta, childPid: child.pid ?? null });
      return realKill();
    };
    return child;
  };
  process.on("worker", (worker) => {
    const threadId = worker.threadId;
    log("worker", { threadId });
    worker.on("exit", (code) => log("worker_exit", { threadId, code }));
  });
}

function logMetrics(tag) {
  try {
    const nodeServices = app
      .getAppMetrics()
      .filter((m) => m.serviceName === NODE_SERVICE)
      .map((m) => ({ pid: m.pid, name: m.name ?? null }));
    log("metrics", { tag, nodeServices });
  } catch (error) {
    log("metrics_failed", { tag, e: describe(error) });
  }
}

const tracked = new Map();

function osPid(wc) {
  try {
    return wc.getOSProcessId();
  } catch {
    return null;
  }
}

function track(wc) {
  const id = wc.id;
  let type = null;
  try {
    type = wc.getType();
  } catch {
    type = null;
  }
  const rec = {
    wc,
    id,
    attached: false,
    acked: false,
    committed: 0,
    lifetimePid: null,
    deadInLifetime: 0,
    crashed: false,
    destroyed: false,
  };
  tracked.set(id, rec);
  log("created", { wc: id, type, pid: osPid(wc) });
  wc.on("did-start-navigation", (details) => {
    if (details?.isMainFrame && !details.isSameDocument) {
      log("start_nav", { wc: id, url: details.url, pid: osPid(wc) });
    }
  });
  wc.on("did-navigate", (_event, url) => {
    const pid = osPid(wc);
    if (pid !== rec.lifetimePid) {
      rec.lifetimePid = pid;
      rec.deadInLifetime = 0;
    } else if (rec.committed > 0) {
      rec.deadInLifetime += 1;
    }
    rec.committed += 1;
    rec.crashed = false;
    log("did_navigate", { wc: id, url, pid });
  });
  wc.on("did-navigate-in-page", (_event, url, isMainFrame) => {
    if (isMainFrame) {
      log("in_page", { wc: id, url, pid: osPid(wc) });
    }
  });
  wc.on("did-frame-navigate", (_event, url, _code, _status, isMainFrame) => {
    if (!isMainFrame) {
      log("frame_nav", { wc: id, url, pid: osPid(wc) });
    }
  });
  wc.on("render-process-gone", (_event, details) => {
    rec.crashed = true;
    log("gone", { wc: id, reason: details?.reason ?? null, pid: osPid(wc) });
  });
  wc.on("destroyed", () => {
    rec.destroyed = true;
    log("destroyed", { wc: id });
  });
  const delay = Number(knobs.startDelayMs);
  if (
    Number.isFinite(delay) &&
    delay >= 0 &&
    knobs.startDelayMs !== undefined
  ) {
    wc.once("did-navigate", () => setTimeout(() => attach(rec), delay));
  } else {
    attach(rec);
  }
}

function attach(rec) {
  const { wc, id } = rec;
  const dbg = wc.debugger;
  try {
    dbg.attach("1.3");
  } catch (error) {
    log("attach_failed", { wc: id, e: describe(error) });
    return;
  }
  rec.attached = true;
  log("attached", { wc: id, pid: osPid(wc) });
  dbg.on("message", (_event, method, params) => onMessage(rec, method, params));
  dbg.on("detach", (_event, reason) =>
    log("detach", { wc: id, reason: reason ?? null })
  );
  const send = (method, params) => dbg.sendCommand(method, params);
  const sent = [
    send("Runtime.enable"),
    send("Debugger.enable"),
    send("Debugger.setSkipAllPauses", { skip: true }),
    send("Profiler.enable"),
  ];
  sent.push(
    knobs.rejectStart
      ? Promise.reject(new Error("fault knob rejectStart"))
      : send("Profiler.startPreciseCoverage", {
          callCount: true,
          detailed: true,
        })
  );
  Promise.all(sent).then(
    () => {
      rec.acked = true;
      log("acked", { wc: id, pid: osPid(wc) });
    },
    (error) => log("start_failed", { wc: id, e: describe(error) })
  );
}

function onMessage(rec, method, params) {
  const pid = osPid(rec.wc);
  if (method === "Runtime.executionContextCreated") {
    const c = params.context;
    log("ctx_created", {
      wc: rec.id,
      pid,
      id: c.id,
      uniqueId: c.uniqueId ?? null,
      origin: c.origin ?? null,
      name: c.name ?? null,
      frameId: c.auxData?.frameId ?? null,
      isDefault: c.auxData?.isDefault === true,
      type: c.auxData?.type ?? null,
    });
  } else if (method === "Runtime.executionContextsCleared") {
    log("ctx_cleared", { wc: rec.id, pid });
  } else if (method === "Debugger.scriptParsed") {
    log("script", {
      wc: rec.id,
      pid,
      scriptId: params.scriptId,
      url: params.url ?? "",
      ctx: params.executionContextId,
      hash: params.hash ?? null,
    });
  }
}

function watchClose(win) {
  let wc = null;
  try {
    wc = win.webContents;
  } catch {
    return;
  }
  const id = wc.id;
  win.on("close", () => {
    log("close", { wc: id });
  });
}

function capped(promise, capMs) {
  let timer;
  return Promise.race([
    promise.then((value) => ({ timedOut: false, value })),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true }), capMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

function takeCapMs(rec) {
  return Math.min(
    TAKE_BASE_CAP_MS + TAKE_CAP_PER_DEAD_DOCUMENT_MS * rec.deadInLifetime,
    TAKE_CAP_MAX_MS
  );
}

function takeable() {
  return [...tracked.values()].filter((rec) => {
    let destroyed = rec.destroyed;
    try {
      destroyed = destroyed || rec.wc.isDestroyed();
    } catch {
      destroyed = true;
    }
    return !destroyed && rec.acked && rec.committed > 0 && !rec.crashed;
  });
}

function flushBudgetMs() {
  const caps = takeable().map(takeCapMs);
  return MAIN_TAKE_CAP_MS + (caps.length > 0 ? Math.max(...caps) : 0);
}

function flushPlan() {
  const budgetMs = flushBudgetMs();
  log("flush_plan", { budgetMs });
  return { budgetMs };
}

function mainFiles() {
  try {
    return fs.readdirSync(MAIN_DIR).filter((name) => {
      const m = COVERAGE_FILE.exec(name);
      return m !== null && Number(m[1]) === process.pid && m[3] === "0";
    });
  } catch {
    return [];
  }
}

function takeMain() {
  const before = new Set(mainFiles());
  const began = ms();
  process.getBuiltinModule("node:v8").takeCoverage();
  const tookMs = ms() - began;
  const added = mainFiles().filter((name) => !before.has(name));
  const file = added.length === 1 ? added[0] : null;
  log("main_take", { file, added: added.length, tookMs });
  if (file !== null && MAIN_DIR) {
    applyMainFileKnobs(path.join(MAIN_DIR, file));
  }
  return file;
}

function applyMainFileKnobs(file) {
  try {
    if (knobs.deleteMainTakeFile) {
      fs.rmSync(file);
    } else if (knobs.truncateMainTakeFile) {
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").slice(0, 40));
    }
  } catch (error) {
    log("knob_failed", { e: describe(error) });
  }
}

async function takeOne(rec, deadlineMs) {
  const capMs = Math.min(
    takeCapMs(rec),
    Math.max(0, Math.floor(deadlineMs - ms()))
  );
  const pid = osPid(rec.wc);
  const takeSeq = log("take_issued", {
    wc: rec.id,
    pid,
    capMs,
    deadDocuments: rec.deadInLifetime,
  });
  if (capMs === 0) {
    log("take_timeout", { wc: rec.id, pid, capMs });
    return;
  }
  const issuedMs = ms();
  try {
    const outcome = await capped(
      rec.wc.debugger.sendCommand("Profiler.takePreciseCoverage"),
      capMs
    );
    if (outcome.timedOut) {
      log("take_timeout", { wc: rec.id, pid: osPid(rec.wc), capMs });
      return;
    }
    const result = Array.isArray(outcome.value?.result)
      ? outcome.value.result
      : [];
    const resultMs = ms();
    writeJson(path.join(RENDERER_DIR, `take-${rec.id}.json`), {
      format: TAKE_FORMAT,
      launch: LAUNCH,
      takeSeq,
      wc: rec.id,
      pid,
      issuedMs,
      resultMs,
      result,
    });
    let functions = 0;
    for (const script of result) {
      functions += Array.isArray(script.functions)
        ? script.functions.length
        : 0;
    }
    log("take_result", {
      wc: rec.id,
      pid: osPid(rec.wc),
      scripts: result.length,
      functions,
    });
  } catch (error) {
    log("take_failed", { wc: rec.id, pid: osPid(rec.wc), e: describe(error) });
  }
}

async function flush(plannedMs) {
  const began = ms();
  const marker = path.join(path.dirname(RENDERER_DIR), "flush.json");
  const currentMs = flushBudgetMs();
  const planned =
    typeof plannedMs === "number" &&
    Number.isFinite(plannedMs) &&
    plannedMs >= 0
      ? Math.floor(plannedMs)
      : null;
  const budgetMs = planned ?? currentMs;
  const state = {
    format: FLUSH_FORMAT,
    launch: LAUNCH,
    budgetMs,
    mainTakeFile: null,
    done: false,
  };
  writeJson(marker, state);
  log("flush_begin", { budgetMs, plannedMs: planned, currentMs });
  state.mainTakeFile = takeMain();
  writeJson(marker, state);
  logMetrics("flush");
  await Promise.all(takeable().map((rec) => takeOne(rec, began + budgetMs)));
  state.done = true;
  writeJson(marker, state);
  log("flush_done", { flushMs: ms() - began });
  return { mainTakeFile: state.mainTakeFile, budgetMs };
}

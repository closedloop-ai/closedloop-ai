"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, ipcMain, protocol } = require("electron");

const HERE = __dirname;
const DIST = path.dirname(HERE);
const RENDERER = path.join(DIST, "renderer");
const WINDOW_PRELOAD = path.join(
  DIST,
  "main",
  "coverage-qualification-preload.cjs"
);
const WITNESS_FILE = process.env.COVERAGE_QUALIFICATION_WITNESS_FILE ?? null;
const SCENARIO = process.env.COVERAGE_QUALIFICATION_SCENARIO ?? "basic";
const USER_DATA = process.env.COVERAGE_QUALIFICATION_USER_DATA;
const LEADING_SLASHES = /^\/+/;
const LOG_POLL_MS = 10;
const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
};

if (USER_DATA) {
  app.setPath("userData", USER_DATA);
}

const counts = new Map();
const now = () => performance.timeOrigin + performance.now();

function record(entry) {
  if (WITNESS_FILE !== null) {
    fs.appendFileSync(WITNESS_FILE, `${JSON.stringify(entry)}\n`);
  }
}

function mw(name) {
  const n = (counts.get(name) ?? 0) + 1;
  counts.set(name, n);
  record({ k: "w", src: "main", name, n, t: now() });
}

function mainBoot() {
  mw("mainBoot");
}

function mainReady() {
  mw("mainReady");
}

function quitTail() {
  mw("quitTail");
}

function onTailIpc() {
  mw("onTailIpc");
}

record({
  k: "start",
  pid: process.pid,
  timeOrigin: performance.timeOrigin,
  scenario: SCENARIO,
  nodeOptions: process.env.NODE_OPTIONS ?? null,
});
mainBoot();

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
  {
    scheme: "app2",
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);

const commits = new Map();
const nonceIndex = new Map();
const history = [];
const waiters = new Set();

function notify(event) {
  for (const waiter of [...waiters]) {
    if (waiter.match(event)) {
      waiters.delete(waiter);
      waiter.resolve(event);
    }
  }
}

function waitFor(match) {
  return new Promise((resolve) => {
    waiters.add({ match, resolve });
  });
}

function waitCommits(wcId, n) {
  if ((commits.get(wcId) ?? 0) >= n) {
    return Promise.resolve();
  }
  return waitFor((e) => e.k === "commit" && e.wc === wcId && e.index + 1 >= n);
}

function waitWitness(wcId, name, minIndex = (commits.get(wcId) ?? 0) - 1) {
  const match = (e) =>
    e.k === "w" &&
    e.src === "renderer" &&
    e.name === name &&
    e.wc === wcId &&
    e.index >= minIndex;
  return history.some(match) ? Promise.resolve() : waitFor(match);
}

function consoleText(args) {
  const [first] = args;
  if (first && typeof first === "object" && typeof first.message === "string") {
    return first.message;
  }
  return typeof args[2] === "string" ? args[2] : null;
}

function onConsole(wcId, args) {
  const text = consoleText(args);
  if (text === null) {
    return;
  }
  const parts = text.split(" ");
  let entry = null;
  if (parts[0] === "WITNESS-DOC" && parts.length >= 4) {
    const index = (commits.get(wcId) ?? 0) - 1;
    nonceIndex.set(parts[1], index);
    entry = {
      k: "doc",
      wc: wcId,
      nonce: parts[1],
      top: parts[2] === "1",
      href: parts.slice(3).join(" "),
      index,
      t: now(),
    };
  } else if (parts[0] === "WITNESS" && parts.length === 5) {
    const index = nonceIndex.get(parts[1]) ?? -1;
    entry = {
      k: "w",
      src: "renderer",
      wc: wcId,
      nonce: parts[1],
      name: parts[2],
      n: Number(parts[3]),
      t: Number(parts[4]),
      index,
    };
    history.push(entry);
  }
  if (entry !== null) {
    record(entry);
    notify(entry);
  }
}

function observe(wc) {
  const id = wc.id;
  commits.set(id, 0);
  wc.on("did-navigate", (_event, url) => {
    const index = commits.get(id) ?? 0;
    commits.set(id, index + 1);
    const entry = { k: "commit", wc: id, index, url, t: now() };
    record(entry);
    notify(entry);
  });
  wc.on("console-message", (...args) => onConsole(id, args));
  wc.on("render-process-gone", (_event, details) => {
    const entry = {
      k: "gone",
      wc: id,
      reason: details?.reason ?? null,
      t: now(),
    };
    record(entry);
    notify(entry);
  });
  wc.on("destroyed", () => {
    const entry = { k: "destroyed", wc: id, t: now() };
    record(entry);
    notify(entry);
  });
}

app.on("web-contents-created", (_event, wc) => observe(wc));

const appUrl = (page) => `app://renderer/${page}`;
const fileUrl = (file) => `file://${file}`;

function makeWindow(
  role,
  { preload = true, allowNavigation = [], allowOpen = [] } = {}
) {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      ...(preload ? { preload: WINDOW_PRELOAD } : {}),
      contextIsolation: true,
      sandbox: false,
    },
  });
  const wc = win.webContents;
  record({ k: "window", role, wc: wc.id });
  const navigable = new Set(allowNavigation);
  wc.on("will-navigate", (event, url) => {
    if (!(navigable.has(url) || url === wc.getURL())) {
      event.preventDefault();
      record({ k: "navigation_denied", wc: wc.id, url });
    }
  });
  const openable = new Set(allowOpen);
  wc.setWindowOpenHandler(({ url }) => {
    if (openable.has(url)) {
      return { action: "allow", overrideBrowserWindowOptions: { show: false } };
    }
    record({ k: "open_denied", wc: wc.id, url });
    return { action: "deny" };
  });
  return win;
}

function closeLikeTheApp(win) {
  win.on("close", (event) => {
    event.preventDefault();
    setImmediate(() => {
      if (!win.isDestroyed()) {
        win.destroy();
      }
    });
  });
}

function once(emitter, event) {
  return new Promise((resolve) =>
    emitter.once(event, (...args) => resolve(args))
  );
}

async function load(win, url) {
  try {
    await win.loadURL(url);
  } catch (error) {
    record({
      k: "load_failed",
      wc: win.webContents.id,
      url,
      e: String(error?.message ?? error),
    });
  }
}

function startLoad(win, url) {
  load(win, url).then(
    () => undefined,
    () => undefined
  );
}

async function navigateAndWait(wc, action) {
  const target = (commits.get(wc.id) ?? 0) + 1;
  const loaded = once(wc, "did-finish-load");
  Promise.resolve()
    .then(action)
    .catch((error) =>
      record({
        k: "load_failed",
        wc: wc.id,
        url: null,
        e: String(error?.message ?? error),
      })
    );
  await waitCommits(wc.id, target);
  await loaded;
}

function serve(root) {
  return (request) => {
    const url = new URL(request.url);
    const rel = decodeURIComponent(url.pathname).replace(LEADING_SLASHES, "");
    const base = url.host === "assets" ? path.join(HERE, "assets") : root;
    const file = path.join(base, rel);
    if (!file.startsWith(base)) {
      return new Response("refused", { status: 403 });
    }
    const type = MIME[path.extname(file)] ?? "application/octet-stream";
    return new Response(fs.readFileSync(file), {
      headers: { "content-type": type },
    });
  };
}

app.on("window-all-closed", () => {});
app.on("will-quit", () => quitTail());

function tailIpc() {
  ipcMain.on("qual-tail", (event) => {
    onTailIpc();
    event.reply("qual-tail-reply");
  });
}

function waitLogLine(match) {
  const file = path.join(
    process.env.DESKTOP_E2E_COVERAGE_RENDERER_DIR ?? "",
    "events.jsonl"
  );
  const found = () => {
    try {
      return fs
        .readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line.trim() !== "")
        .some((line) => match(JSON.parse(line)));
    } catch {
      return false;
    }
  };
  return new Promise((resolve) => {
    const poll = setInterval(() => {
      if (found()) {
        clearInterval(poll);
        resolve();
      }
    }, LOG_POLL_MS);
  });
}

const ctx = {
  app,
  HERE,
  DIST,
  RENDERER,
  appUrl,
  fileUrl,
  makeWindow,
  closeLikeTheApp,
  load,
  startLoad,
  navigateAndWait,
  once,
  waitCommits,
  waitWitness,
  waitFor,
  waitLogLine,
  record,
  mw,
  tailIpc,
};

const scenarios = require("./scenarios.cjs");
const scenario = scenarios[SCENARIO];
globalThis.__qualSteps = {};
globalThis.__qualReady = app.whenReady().then(async () => {
  protocol.handle("app", serve(RENDERER));
  protocol.handle("app2", serve(RENDERER));
  if (scenario === undefined) {
    throw new Error(`unknown qualification scenario ${SCENARIO}`);
  }
  const steps = (await scenario(ctx)) ?? {};
  Object.assign(globalThis.__qualSteps, steps);
  mainReady();
  record({ k: "ready", t: now() });
  return true;
});

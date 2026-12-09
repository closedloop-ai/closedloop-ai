"use strict";

const childProcess = require("node:child_process");
const path = require("node:path");
const { Worker } = require("node:worker_threads");
const { utilityProcess } = require("electron");

const HERE = __dirname;
const DIST = path.dirname(HERE);
const QUALIFICATION_ROOT = path.resolve(DIST, "..", "..", "..");
const CLI = path.join(
  QUALIFICATION_ROOT,
  "tools",
  "coverage-qualification-cli.cjs"
);
const DAEMON = path.join(DIST, "main", "coverage-qualification-daemon.js");

function exited(emitter) {
  return new Promise((resolve) =>
    emitter.once("exit", (code) => resolve(code))
  );
}

function message(emitter, accept) {
  return new Promise((resolve) => {
    const listener = (data) => {
      if (accept(data)) {
        emitter.off("message", listener);
        resolve(data);
      }
    };
    emitter.on("message", listener);
  });
}

async function mainWorker(ctx) {
  const worker = new Worker(path.join(HERE, "main-worker.cjs"));
  const ran = await message(worker, (m) => m?.ran === true);
  ctx.record({
    k: "note",
    what: "main_worker",
    threadId: worker.threadId,
    nodeOptions: ran.nodeOptions,
  });
  const done = exited(worker);
  await worker.terminate();
  await done;
}

async function killedUtility(ctx) {
  const child = utilityProcess.fork(
    path.join(HERE, "utility.cjs"),
    ["killed"],
    {
      serviceName: "qualification-killed",
    }
  );
  const ran = await message(child, (m) => m?.ran === true);
  ctx.record({
    k: "note",
    what: "utility_killed",
    pid: child.pid,
    nodeOptions: ran.nodeOptions,
  });
  const done = exited(child);
  child.kill();
  await done;
}

async function exitRaceUtility(ctx, mode) {
  const child = utilityProcess.fork(path.join(HERE, "utility.cjs"), [mode], {
    serviceName: `qualification-${mode}`,
  });
  const ran = await message(child, (m) => m?.nestedRan === true);
  ctx.record({
    k: "note",
    what: `utility_${mode}`,
    pid: child.pid,
    nodeOptions: ran.nodeOptions,
    nestedNodeOptions: ran.nestedNodeOptions,
  });
  const done = exited(child);
  const closed = message(child, (m) => m === "closed");
  child.postMessage("close");
  await closed;
  child.kill();
  await done;
}

function nodeChild(ctx, what, file) {
  return new Promise((resolve) => {
    const child = childProcess.spawn(process.execPath, [file], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.on("close", (code) => {
      ctx.record({
        k: "note",
        what,
        pid: child.pid,
        code,
        stdout: stdout.trim(),
      });
      resolve();
    });
  });
}

async function runAll(ctx) {
  await mainWorker(ctx);
  await killedUtility(ctx);
  await exitRaceUtility(ctx, "exit-race");
  await nodeChild(ctx, "cli", CLI);
}

async function runUnlisted(ctx) {
  await exitRaceUtility(ctx, "unlisted");
  await nodeChild(ctx, "daemon", DAEMON);
}

module.exports = { runAll, runUnlisted };

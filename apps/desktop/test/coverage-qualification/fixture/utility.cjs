"use strict";

const path = require("node:path");
const { Worker } = require("node:worker_threads");

const MODE = process.argv[2] ?? "killed";

function utilityWork() {
  return MODE.length;
}

utilityWork();

if (MODE === "killed") {
  process.parentPort.postMessage({
    ran: true,
    nodeOptions: process.env.NODE_OPTIONS ?? null,
  });
} else {
  const entry =
    MODE === "unlisted"
      ? path.join(
          __dirname,
          "..",
          "main",
          "coverage-qualification-unlisted-worker.js"
        )
      : path.join(__dirname, "nested-worker.cjs");
  const worker = new Worker(entry);
  worker.once("message", (nested) => {
    process.parentPort.postMessage({
      nestedRan: true,
      nodeOptions: process.env.NODE_OPTIONS ?? null,
      nestedNodeOptions: nested.nodeOptions,
    });
  });
  process.parentPort.on("message", async (event) => {
    if (event.data === "close") {
      await worker.terminate();
      process.parentPort.postMessage("closed");
      process.exit(0);
    }
  });
}

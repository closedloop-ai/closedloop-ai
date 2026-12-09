"use strict";

const { parentPort } = require("node:worker_threads");

function nestedWork() {
  return 3;
}

nestedWork();
parentPort.postMessage({ nodeOptions: process.env.NODE_OPTIONS ?? null });
setInterval(nestedWork, 1000);

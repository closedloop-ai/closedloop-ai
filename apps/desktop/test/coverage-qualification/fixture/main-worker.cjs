"use strict";

const { parentPort } = require("node:worker_threads");

function mainWorkerWork() {
  return 5;
}

mainWorkerWork();
parentPort.postMessage({
  ran: true,
  nodeOptions: process.env.NODE_OPTIONS ?? null,
});
setInterval(mainWorkerWork, 1000);

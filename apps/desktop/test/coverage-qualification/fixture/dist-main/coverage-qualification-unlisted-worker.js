const { parentPort } = require("node:worker_threads");

function unlistedWork() {
  return 11;
}

unlistedWork();
parentPort.postMessage({ nodeOptions: process.env.NODE_OPTIONS ?? null });
setInterval(unlistedWork, 1000);

"use strict";

const { ipcMain } = require("electron");

const CHANNELS = {
  getPage: "desktop:docs-help:get-page",
  search: "desktop:docs-help:search",
};

const GATE_KEY = "__clE2eDocsHelpFailureGate";

const FAILURE_MESSAGE = "e2e docs-help read failure";

if (process.env.CL_E2E_DOCS_HELP_FAILURE_GATE === "1") {
  const makeOperationGate = () => ({
    failing: false,
    succeeded: 0,
    failed: 0,
  });

  const operations = {
    getPage: makeOperationGate(),
    search: makeOperationGate(),
  };

  const readOperation = (operation) => {
    const found = Object.hasOwn(operations, operation)
      ? operations[operation]
      : undefined;
    if (!found) {
      throw new Error(
        `unknown docs-help failure gate operation "${operation}"`
      );
    }
    return found;
  };

  globalThis[GATE_KEY] = {
    arm(operation) {
      readOperation(operation).failing = true;
    },
    disarm(operation) {
      readOperation(operation).failing = false;
    },
    stats(operation) {
      const gate = readOperation(operation);
      return { failed: gate.failed, succeeded: gate.succeeded };
    },
  };

  const registerHandler = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    const operation = Object.keys(CHANNELS).find(
      (name) => CHANNELS[name] === channel
    );
    if (operation === undefined) {
      return registerHandler(channel, listener);
    }
    const gate = operations[operation];
    return registerHandler(channel, async (event, ...args) => {
      if (gate.failing) {
        gate.failed += 1;
        throw new Error(FAILURE_MESSAGE);
      }
      const response = await listener(event, ...args);
      gate.succeeded += 1;
      return response;
    });
  };
}

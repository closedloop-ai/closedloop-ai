"use strict";

const { ipcMain } = require("electron");

const CHANNEL = "desktop:shared-branches:list";
const GATE_KEY = "__clE2eBranchesPageDataGate";

const gate = {
  armed: false,
  skewed: false,
  dispatched: 0,
  settled: 0,
  nextId: 1,
  pending: [],
  requests: [],
  arm() {
    gate.armed = true;
    return gate.dispatched;
  },
  skew() {
    gate.skewed = true;
    return gate.dispatched;
  },
  snapshot() {
    return gate.pending.map(({ id, request }) => ({ id, request }));
  },
  stats() {
    return {
      dispatched: gate.dispatched,
      pending: gate.pending.length,
      requests: gate.requests.map(({ id, request }) => ({ id, request })),
      settled: gate.settled,
    };
  },
  release(id) {
    const entry = takePending(id);
    gate.settled += 1;
    entry.resolve(entry.response);
    return entry.id;
  },
  reject(id) {
    const entry = takePending(id);
    gate.settled += 1;
    entry.reject(new Error("E2E held Branches page-data rejection"));
    return entry.id;
  },
};

globalThis[GATE_KEY] = gate;

const registerHandler = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => {
  if (channel !== CHANNEL) {
    return registerHandler(channel, listener);
  }
  return registerHandler(channel, async (event, ...args) => {
    gate.dispatched += 1;
    const id = gate.nextId;
    gate.nextId += 1;
    gate.requests.push({ id, request: args[0] });
    const shouldHold = gate.armed;
    const real = await listener(event, ...args);
    const response = gate.skewed ? withAdditiveServerFields(real) : real;
    if (!shouldHold) {
      gate.settled += 1;
      return response;
    }
    return new Promise((resolve, reject) => {
      gate.pending.push({ id, request: args[0], response, resolve, reject });
    });
  });
};

function takePending(id) {
  const index = gate.pending.findIndex((entry) => entry.id === id);
  if (index < 0) {
    throw new Error(`No held Branches page-data response #${id}`);
  }
  return gate.pending.splice(index, 1)[0];
}

function withAdditiveServerFields(list) {
  if (!(list?.pageInfo && list.facets?.names)) {
    return list;
  }
  const names = list.facets.names;
  return {
    ...list,
    pageInfo: { ...list.pageInfo, generatedBy: "e2e-newer-producer" },
    facets: {
      ...list.facets,
      phases: { availability: names.availability, options: [] },
      names: {
        ...names,
        note: "additive",
        options: names.options.map((option) => ({
          ...option,
          description: "additive",
        })),
      },
    },
  };
}

"use strict";

const { ipcMain } = require("electron");

const CHANNEL = "desktop:shared-agent-sessions:page-data";

const LIST_PAGE_CHANNEL = "desktop:shared-agent-sessions:list-page";

const GATE_KEY = "__clE2eSessionsPageDataGate";

if (process.env.CL_E2E_SESSIONS_PAGE_DATA_GATE === "1") {
  const gate = {
    dispatched: 0,
    settled: 0,
    failUsage: false,
    passUntil: Number.POSITIVE_INFINITY,
    pending: [],
    filters: [],
    listPage: { filters: [], held: false, pending: [] },
    hold() {
      gate.listPage.held = true;
      gate.passUntil = gate.settled;
      return gate.passUntil;
    },
    arm() {
      gate.failUsage = true;
      gate.passUntil = gate.settled + 1;
      return gate.passUntil;
    },
    resume() {
      gate.listPage.held = false;
      for (const resolve of gate.listPage.pending.splice(0)) {
        resolve();
      }
      gate.passUntil = Number.POSITIVE_INFINITY;
      return gate.release();
    },
    release() {
      const released = gate.pending.splice(0);
      for (const resolve of released) {
        resolve();
      }
      return released.length;
    },
  };
  globalThis[GATE_KEY] = gate;

  const withNonFiniteRow = (page) =>
    gate.nonFiniteRowName
      ? {
          ...page,
          items: page.items.map((item) =>
            item.name === gate.nonFiniteRowName
              ? {
                  ...item,
                  estimatedCost: Number.NaN,
                  outputTokens: Number.POSITIVE_INFINITY,
                }
              : item
          ),
        }
      : page;

  const registerHandler = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    if (channel === LIST_PAGE_CHANNEL) {
      return registerHandler(channel, async (event, ...args) => {
        gate.listPage.filters.push(args[0] ?? null);
        const response = await listener(event, ...args);
        if (gate.listPage.held) {
          await new Promise((resolve) => {
            gate.listPage.pending.push(resolve);
          });
        }
        if (
          !response ||
          typeof response !== "object" ||
          !Object.hasOwn(response, "page")
        ) {
          return response;
        }
        const page = withNonFiniteRow(response.page);
        return page === response.page ? response : { ...response, page };
      });
    }
    if (channel !== CHANNEL) {
      return registerHandler(channel, listener);
    }
    return registerHandler(channel, async (event, ...args) => {
      gate.dispatched += 1;
      gate.filters.push(args[0] ?? null);
      const response = await listener(event, ...args);
      if (gate.settled >= gate.passUntil) {
        await new Promise((resolve) => {
          gate.pending.push(resolve);
        });
      }
      gate.settled += 1;
      if (
        !response ||
        typeof response !== "object" ||
        !Object.hasOwn(response, "list")
      ) {
        return response;
      }
      const list = withNonFiniteRow(response.list);
      if (!gate.failUsage) {
        return list === response.list ? response : { ...response, list };
      }
      return {
        list,
        usageError: true,
        usageErrorTransient: true,
      };
    });
  };
}

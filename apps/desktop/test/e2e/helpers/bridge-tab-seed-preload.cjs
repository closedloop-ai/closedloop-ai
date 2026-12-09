"use strict";
const failedKeys = [];
for (const [key, value] of Object.entries(
  JSON.parse(process.env.CLOSEDLOOP_BRIDGE_TAB_LOCAL_STORAGE_SEED ?? "{}")
)) {
  try {
    localStorage.setItem(key, value);
  } catch (error) {
    failedKeys.push(`${key}: ${String(error)}`);
  }
}
if (failedKeys.length > 0) {
  throw new Error(
    `bridge-tab-seed-preload could not seed localStorage: ${failedKeys.join("; ")}`
  );
}

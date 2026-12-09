import assert from "node:assert/strict";
import { test } from "vitest";
import { KEEP_RAW_ENTRY_FORMAT } from "./e2e/helpers/desktop-e2e-coverage-keep-raw.js";
import { KEEP_RAW_INVENTORY_FORMAT } from "./e2e/helpers/desktop-e2e-coverage-keep-raw-seal.js";
import { COVERAGE_EVENTS_FORMAT } from "./e2e/helpers/desktop-e2e-coverage-ledger-events.js";
import { DESKTOP_E2E_COVERAGE_INSTRUMENT_VERSION } from "./e2e/helpers/desktop-e2e-coverage-reduce.js";

test("the instrument is 3", () => {
  assert.equal(DESKTOP_E2E_COVERAGE_INSTRUMENT_VERSION, "3");
});

test("the event log format is sa-e2e-cov-events-2", () => {
  assert.equal(COVERAGE_EVENTS_FORMAT, "sa-e2e-cov-events-2");
});

test("the raw evidence inventory is sa-e2e-cov-keep-raw-1, its entries sa-e2e-cov-keep-raw-entry-1", () => {
  assert.equal(KEEP_RAW_INVENTORY_FORMAT, "sa-e2e-cov-keep-raw-1");
  assert.equal(KEEP_RAW_ENTRY_FORMAT, "sa-e2e-cov-keep-raw-entry-1");
});

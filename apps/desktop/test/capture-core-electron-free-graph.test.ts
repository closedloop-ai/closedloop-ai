import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  electronOnlyViolations,
  unreadableMessage,
} from "./helpers/electron-free-graph-walk.js";

const CAPTURE_CORE_ENTRIES = [
  "src/main/dashboard/agent-capture-core.ts",
  "src/main/agent-sync/desktop-sync-lane-factories.ts",
  "src/main/transcript-sync/desktop-transcript-sync-factory.ts",
];

describe("capture core is electron-free (ISS-13452)", () => {
  test("the capture core and the transcript lane factories reach no electron, electron-log or electron-store at link time", () => {
    const { violations, unreadable } = electronOnlyViolations(
      new Map(CAPTURE_CORE_ENTRIES.map((file) => [file, file]))
    );

    assert.deepEqual(unreadable, [], unreadableMessage(unreadable));
    assert.deepEqual(
      violations,
      [],
      `These capture-core modules reach an Electron-only package at link time, so the headless daemon cannot load them under plain Node:\n${violations.join("\n")}`
    );
  });
});

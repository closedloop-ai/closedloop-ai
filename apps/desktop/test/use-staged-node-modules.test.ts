import assert from "node:assert/strict";
import { describe, test } from "vitest";
import useStagedNodeModules from "../scripts/use-staged-node-modules.mjs";

describe("ISS-5303: the electron-builder beforeBuild hook", () => {
  test("returns false so electron-builder does not re-collect node_modules", () => {
    assert.equal(useStagedNodeModules(), false);
  });
});

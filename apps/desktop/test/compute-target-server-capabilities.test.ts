import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { parseServerCapabilities } from "../src/main/cloud/compute-target-registrar.js";
import { ALL_SERVER_CAPABILITIES } from "./helpers/daemon-cloud-stub.js";

const FLAGS = Object.keys(ALL_SERVER_CAPABILITIES);

describe("parseServerCapabilities", () => {
  test("each flag parses only on an explicit true", () => {
    for (const flag of FLAGS) {
      assert.deepEqual(parseServerCapabilities({ [flag]: true }), {
        [flag]: true,
      });
      assert.equal(parseServerCapabilities({ [flag]: "true" }), undefined);
      assert.equal(parseServerCapabilities({ [flag]: false }), undefined);
      assert.equal(parseServerCapabilities({ [flag]: 1 }), undefined);
    }
  });

  test("keeps the true flags out of a mixed bag", () => {
    assert.deepEqual(
      parseServerCapabilities({
        agentSessionSync: true,
        agentSessionSyncCompression: "true",
        agentSessionSyncActivityChunking: false,
        agentSessionSyncMonitoredActivity: true,
      }),
      { agentSessionSync: true, agentSessionSyncMonitoredActivity: true }
    );
  });

  test("ignores the signing capability an older server still advertises (ISS-12784)", () => {
    assert.equal(
      parseServerCapabilities({ computeTargetSigning: true }),
      undefined
    );
    assert.equal(
      parseServerCapabilities({ computeTargetSigning: "true" }),
      undefined
    );
    assert.deepEqual(
      parseServerCapabilities({
        computeTargetSigning: true,
        agentSessionSync: true,
      }),
      { agentSessionSync: true }
    );
  });

  test("returns undefined for a missing, non-object, or empty bag", () => {
    for (const value of [
      undefined,
      null,
      "",
      "agentSessionSync",
      1,
      true,
      {},
    ]) {
      assert.equal(parseServerCapabilities(value), undefined);
    }
  });
});

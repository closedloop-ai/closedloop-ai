import assert from "node:assert/strict";
import type { Node } from "typescript6";
import {
  forEachChild,
  isCallExpression,
  isPropertyAccessExpression,
} from "typescript6";
import { describe, test } from "vitest";

import { RendererReadinessGates } from "../src/main/lifecycle/renderer-readiness-gates.js";
import {
  callPathFrom,
  callSitesOf,
  callsInside,
  findMethod,
  parseAppModule,
} from "./support/app-module-ast.js";

const LANE_OWNER_METHOD = "startSyncLanesAtBoot";
const RENDERER_GATED_METHOD = "startAgentCapture";
const WINDOW_DEFERRED_METHOD = "schedulePostInitialWindowBootTasks";
const BOOT_METHOD = "boot";
const LANE_START_CALL = "startAgentSessionSync";

const RENDERER_OR_WINDOW_WAITS = new Set([
  "whenInitiallyShown",
  "whenInitialRendererMounted",
  "whenInitialDashboardDataServed",
  "whenInitialRendererLiveDbIdle",
  "whenInitialDashboardBackgroundWorkAllowed",
  "whenInitialCollectorImportComplete",
  "waitForInitialWindowRevealReadiness",
  "waitForInitialDashboardDataServedOrTimeout",
  "waitForInitialRendererLiveDbIdleOrTimeout",
  "waitForDashboardReadinessBeforeCloudSocket",
  "waitForRendererBackgroundSlot",
  "waitForReadiness",
]);

function rendererGateCallsInside(methodName: string): string[] {
  const sourceFile = parseAppModule();
  const method = findMethod(methodName, sourceFile);
  const names: string[] = [];
  const visit = (node: Node): void => {
    if (
      isCallExpression(node) &&
      isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText(sourceFile) === "this.rendererGates"
    ) {
      names.push(node.expression.name.getText(sourceFile));
    }
    forEachChild(node, visit);
  };
  forEachChild(method, visit);
  return names;
}

function laneStartPath(): { waits: string[]; roots: string[] } {
  return callPathFrom(LANE_START_CALL, RENDERER_OR_WINDOW_WAITS);
}

describe("ISS-4717 the sync lanes are started, always", () => {
  test("the lane owner starts them", () => {
    assert.ok(
      callsInside(LANE_OWNER_METHOD).includes("startAgentSessionSync"),
      `${LANE_OWNER_METHOD} is the only place the four upload lanes are started; dropping this call strands every locally captured row`
    );
  });

  test("the lane owner consults NO renderer readiness gate", () => {
    assert.deepEqual(
      rendererGateCallsInside(LANE_OWNER_METHOD),
      [],
      "sync lane startup must not consult renderer readiness"
    );
  });

  test("capture startup does NOT start the lanes", () => {
    assert.equal(
      callsInside(RENDERER_GATED_METHOD).includes("startAgentSessionSync"),
      false,
      `${RENDERER_GATED_METHOD} awaits renderer gates; starting the lanes here re-gates them on the renderer`
    );
  });

  test("nothing awaits an unbounded collector-import promise", () => {
    assert.equal(
      callsInside(RENDERER_GATED_METHOD).includes(
        "whenInitialCollectorImportComplete"
      ),
      false,
      "whenInitialCollectorImportComplete never fires on a timed-out boot import"
    );
  });

  test("the window-deferred boot block does NOT start the lanes", () => {
    assert.equal(
      callsInside(WINDOW_DEFERRED_METHOD).includes(LANE_START_CALL),
      false,
      `${WINDOW_DEFERRED_METHOD} runs only after the window reveal; starting the lanes there strands every row when the renderer dies before its first readiness IPC`
    );
  });

  test("the lane start has exactly ONE call site", () => {
    assert.equal(
      callSitesOf(LANE_START_CALL, parseAppModule()).length,
      1,
      `${LANE_START_CALL} must have a single caller (${LANE_OWNER_METHOD}); a second one is a second policy for when the lanes start`
    );
  });

  test("NO renderer/window promise sits anywhere on the path to the lane start", () => {
    assert.deepEqual(
      laneStartPath().waits,
      [],
      "the lane start must not be re-parented under a renderer- or window-readiness promise; those resolve off signals the main process cannot produce for itself"
    );
  });

  test("the lane start is reachable from boot() itself", () => {
    assert.deepEqual(laneStartPath().roots, [BOOT_METHOD]);
  });
});

describe("ISS-4717 RendererReadinessGates exposes no unbounded import wait", () => {
  test("the collector-import signal is a boolean, not a promise", () => {
    const gates = new RendererReadinessGates({
      info: () => undefined,
      warn: () => undefined,
    });
    assert.equal(
      "whenInitialCollectorImportComplete" in gates,
      false,
      "read isInitialCollectorImportComplete(); do not reintroduce an unbounded promise"
    );
    assert.equal(typeof gates.isInitialCollectorImportComplete, "function");
  });

  test("the boolean still reports the genuine completion it gates cloud reads on", () => {
    const gates = new RendererReadinessGates({
      info: () => undefined,
      warn: () => undefined,
    });
    assert.equal(gates.isInitialCollectorImportComplete(), false);
    gates.notifyInitialCollectorImportComplete();
    assert.equal(gates.isInitialCollectorImportComplete(), true);
  });
});

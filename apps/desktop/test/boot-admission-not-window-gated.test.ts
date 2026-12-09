import assert from "node:assert/strict";
import type { CallExpression, Node, SourceFile } from "typescript6";
import { forEachChild, isCallExpression } from "typescript6";
import { describe, test } from "vitest";

import type { RendererReadinessGates } from "../src/main/lifecycle/renderer-readiness-gates.js";
import type { BoundedSlot } from "./support/app-module-ast.js";
import {
  calleeName,
  callPathFrom,
  callSitesOf,
  isInBoundedSlot,
  parseAppModule,
} from "./support/app-module-ast.js";

const WINDOW_REVEAL_WAIT = "whenInitiallyShown";
const BOUNDED_SLOTS: readonly BoundedSlot[] = [
  { wrapper: "scheduleAfterBootAdmission", argumentIndex: 0 },
  {
    wrapper: "startAfterInitialUi",
    argumentIndex: 0,
    property: "waitForWindowReveal",
  },
];

const BOUNDED_OWNERS = BOUNDED_SLOTS.map((slot) => slot.wrapper);
const RUNTIME_COMPOSITION_CALL = "ensureAgentDashboardDesignSystemRuntime";
const CLOUD_REGISTRATION_SCHEDULER =
  "scheduleCloudRegistrationStartAfterInitialUi";
const BOOT_METHOD = "boot";

const UNARMED_RENDERER_GATE_WAITS: readonly (keyof RendererReadinessGates)[] = [
  "whenInitialRendererMounted",
  "whenInitialDashboardDataServed",
  "whenInitialRendererLiveDbIdle",
];

const UNARMED_WINDOW_WAITS = new Set<string>([
  WINDOW_REVEAL_WAIT,
  ...UNARMED_RENDERER_GATE_WAITS,
]);

function windowRevealCallSites(sourceFile: SourceFile): CallExpression[] {
  return callSitesOf(WINDOW_REVEAL_WAIT, sourceFile);
}

function describeSlot(slot: BoundedSlot): string {
  const argument = `argument ${slot.argumentIndex}`;
  return slot.property === undefined
    ? `${slot.wrapper}() ${argument}`
    : `${slot.wrapper}() ${argument}.${slot.property}`;
}

function allCalleeNames(sourceFile: SourceFile): string[] {
  const names: string[] = [];
  const visit = (node: Node): void => {
    if (isCallExpression(node)) {
      names.push(calleeName(node, sourceFile));
    }
    forEachChild(node, visit);
  };
  forEachChild(sourceFile, visit);
  return names;
}

describe("ISS-5990 boot admission is bounded by the main process, not the renderer", () => {
  test("EVERY window-reveal wait in app.ts is wrapped by the bounded admission helper", () => {
    const sourceFile = parseAppModule();
    const sites = windowRevealCallSites(sourceFile);

    assert.ok(
      sites.length > 0,
      `${WINDOW_REVEAL_WAIT} disappeared from app.ts; the reveal fast path is meant to be KEPT, only bounded`
    );
    const unwrapped = sites.filter(
      (site) => !isInBoundedSlot(site, BOUNDED_SLOTS, sourceFile)
    );
    assert.equal(
      unwrapped.length,
      0,
      `${unwrapped.length} call(s) to ${WINDOW_REVEAL_WAIT}() are handed to no bounding owner (${BOUNDED_OWNERS.join(", ")}); that promise is armed only by the renderer-ready IPC or an explicit show, so a headless boot never passes it`
    );
  });

  test("both admission sites are still wired, not just one", () => {
    const called = allCalleeNames(parseAppModule());
    for (const owner of BOUNDED_OWNERS) {
      assert.ok(
        called.includes(owner),
        `${owner} must still be wired from app.ts; dropping it re-strands one half of a headless boot`
      );
    }
  });

  test("runtime composition is reachable from boot() with no raw window wait on the path", () => {
    const { waits, roots } = callPathFrom(
      RUNTIME_COMPOSITION_CALL,
      UNARMED_WINDOW_WAITS,
      BOUNDED_SLOTS
    );

    assert.deepEqual(
      waits,
      [],
      "the agent-dashboard runtime must not be composed behind an unarmed window promise; a null sync source is indistinguishable from having nothing to send"
    );
    assert.deepEqual(
      roots,
      [BOOT_METHOD],
      `runtime composition must stay reachable from ${BOOT_METHOD}(); found roots: ${roots.join(", ")}`
    );
  });

  test("the cloud registration start has no raw window wait on its path from boot()", () => {
    const { waits, roots } = callPathFrom(
      CLOUD_REGISTRATION_SCHEDULER,
      UNARMED_WINDOW_WAITS,
      BOUNDED_SLOTS
    );

    assert.deepEqual(waits, []);
    assert.deepEqual(roots, [BOOT_METHOD]);
  });

  test("the reveal is still consulted at EACH bounded site, not dropped", () => {
    const sourceFile = parseAppModule();
    for (const slot of BOUNDED_SLOTS) {
      const consulted = windowRevealCallSites(sourceFile).filter((site) =>
        isInBoundedSlot(site, [slot], sourceFile)
      );
      assert.ok(
        consulted.length >= 1,
        `${describeSlot(slot)} no longer receives ${WINDOW_REVEAL_WAIT}(); that owner has stopped yielding to first paint, and a reveal call under a DIFFERENT owner does not cover it`
      );
    }
  });
});

import assert from "node:assert/strict";
import { join } from "node:path";
import ts from "typescript6";
import { test } from "vitest";
import { createMaintenanceSettleNotifier } from "../src/main/lifecycle/post-boot-maintenance-settle.js";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const RUNTIME_PATH = join(
  import.meta.dirname,
  "../src/main/dashboard/agent-capture-core.ts"
);

const LIFECYCLE_PATH = join(
  import.meta.dirname,
  "../src/main/dashboard/agent-dashboard-db-host-lifecycle.ts"
);

const MAINTENANCE_PATH = join(
  import.meta.dirname,
  "../src/main/dashboard/post-boot-maintenance.ts"
);

test("the dashboard runtime WIRES the extracted post-boot maintenance chain", () => {
  const call = findCreatePostBootMaintenanceCall();
  assert.ok(
    call,
    "agent-capture-core.ts must call createPostBootMaintenance() — without it the DATA_REVISION rebuild, artifact-link backfill, and activity-segment re-tiling never run after boot"
  );
});

test("that wire supplies the ISS-4823 db-host memory-pressure arm", () => {
  const call = findCreatePostBootMaintenanceCall();
  assert.ok(call, "createPostBootMaintenance() call not found");
  const properties = objectArgumentPropertyNames(call);

  assert.ok(
    properties.has("isDbHostUnderMemoryPressure"),
    "the createPostBootMaintenance() wire must pass isDbHostUnderMemoryPressure — an unsupplied arm reads as 'no pressure' forever, which is the ISS-4823 defect"
  );
  assert.ok(
    properties.has("hasRecentRendererRead"),
    "the createPostBootMaintenance() wire must pass hasRecentRendererRead"
  );
});

test("the db-host lifecycle EXPOSES the pressure read the wire consumes", () => {
  const source = parseTypeScriptFile(LIFECYCLE_PATH);
  let exposed = false;
  forEachNode(source, (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "isUnderMemoryPressure"
    ) {
      exposed = true;
    }
  });
  assert.ok(
    exposed,
    "agent-dashboard-db-host-lifecycle.ts must expose isUnderMemoryPressure() — it owns the DbHostClient the cached level lives on"
  );
});

test("the rebuild HANDS OFF its changed sessions to the sync enqueue + live inject", () => {
  const call = findCall(MAINTENANCE_PATH, "runDataRevisionSyncEnqueueAndFeed");
  assert.ok(
    call,
    "post-boot-maintenance.ts must call runDataRevisionSyncEnqueueAndFeed() — without it a DATA_REVISION rebuild re-derives sessions locally and never enqueues them for sync"
  );
  const properties = objectArgumentPropertyNames(call);

  for (const required of [
    "changedSessionIds",
    "capturedComputeTargetId",
    "enqueueOutboxEntries",
    "resolveLiveComputeTargetId",
    "injectSyncBackfillIds",
    "shouldContinue",
  ]) {
    assert.ok(
      properties.has(required),
      `the runDataRevisionSyncEnqueueAndFeed() hand-off must pass ${required} — dropping it silently disables the guard it carries`
    );
  }
});

test("ISS-8601: the runtime re-arms maintenance from the boot-import TIMEOUT arm", () => {
  const arm = findPropertyInitializer(RUNTIME_PATH, "onBootImportTimeout");
  assert.ok(
    arm,
    "agent-capture-core.ts must define an onBootImportTimeout arm"
  );
  const call = findCallWithin(arm, "scheduleWhenRendererIdle");
  assert.ok(
    call,
    "agent-capture-core.ts must call scheduleWhenRendererIdle() from onBootImportTimeout — without it a wedged first launch never re-derives anything"
  );
  const properties = objectArgumentPropertyNames(call);
  for (const required of ["run", "log"]) {
    assert.ok(
      properties.has(required),
      `the scheduleWhenRendererIdle() wire must pass ${required}`
    );
  }
  // ISS-14772 ((orchestrator) direction 2026-11-25): the timed-out import's re-arm is a
  // main-process timer, so the renderer signal that would defer it is
  // deliberately NOT passed.
  assert.ok(
    !properties.has("hasRecentRendererRead"),
    "the timed-out import re-arm must not wait on renderer idleness"
  );
});

test("ISS-8601: the re-armed run does NOT claim the import complete", () => {
  const arm = findPropertyInitializer(RUNTIME_PATH, "onBootImportTimeout");
  assert.ok(
    arm,
    "agent-capture-core.ts must define an onBootImportTimeout arm"
  );
  let passesFalse = false;
  forEachNode(arm, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "schedulePostBootMaintenance" &&
      node.arguments.length === 1 &&
      node.arguments[0].kind === ts.SyntaxKind.FalseKeyword
    ) {
      passesFalse = true;
    }
  });
  assert.ok(
    passesFalse,
    "the timeout re-arm must call schedulePostBootMaintenance(false) — claiming readiness over sources that were never imported is the defect the watchdog exists to avoid"
  );
});

test("ISS-11610: timeout releases background work without opening session upload readiness", () => {
  const arm = findPropertyInitializer(RUNTIME_PATH, "onBootImportTimeout");
  assert.ok(arm, "onBootImportTimeout arm not found");
  let opensProjectionReadiness = false;
  forEachNode(arm, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "notifySessionProjectionSettled"
    ) {
      opensProjectionReadiness = true;
    }
  });

  assert.equal(
    opensProjectionReadiness,
    false,
    "the timeout arm must keep uploads closed until its re-armed maintenance settles"
  );
});

test("ISS-8601: claimImportComplete false SUPPRESSES the readiness claim", () => {
  let importComplete = 0;
  let settled = 0;
  createMaintenanceSettleNotifier({
    claimImportComplete: false,
    onImportComplete: () => {
      importComplete++;
    },
    onSettled: () => {
      settled++;
    },
  })();

  assert.equal(importComplete, 0, "the cloud-read readiness bit must not move");
  assert.equal(
    settled,
    1,
    "but the deferred startup work is still released — the timeout arm already did this"
  );
});

test("ISS-8601: the DEFAULT path still claims it, so a real completion is unchanged", () => {
  let importComplete = 0;
  let settled = 0;
  createMaintenanceSettleNotifier({
    claimImportComplete: true,
    onImportComplete: () => {
      importComplete++;
    },
    onSettled: () => {
      settled++;
    },
  })();

  assert.equal(importComplete, 1);
  assert.equal(settled, 1);
});

for (const handle of ["timedOutMaintenanceReArm", "failedRebuildReArm"]) {
  test(`ISS-8601 / ISS-14472: cancelCollectorMaintenance CANCELS the pending ${handle}`, () => {
    const source = parseTypeScriptFile(RUNTIME_PATH);
    let cancelsInside = false;
    forEachNode(source, (node) => {
      if (
        !(
          ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.name.text === "cancelCollectorMaintenance" &&
          node.initializer
        )
      ) {
        return;
      }
      forEachNode(node.initializer, (inner) => {
        if (
          ts.isCallExpression(inner) &&
          inner.expression.getText(source).includes(handle)
        ) {
          cancelsInside = true;
        }
      });
    });
    assert.ok(
      cancelsInside,
      `cancelCollectorMaintenance must cancel ${handle} — otherwise a restart leaves a live timer that fires maintenance on a superseded generation`
    );
  });
}

test("ISS-14472: the runtime re-arms a failed rebuild through the rerun flips share", () => {
  const call = findCreatePostBootMaintenanceCall();
  assert.ok(call, "createPostBootMaintenance() call not found");
  const arm = propertyInitializer(call, "retryFailedRebuild");
  assert.ok(
    arm,
    "the createPostBootMaintenance() wire must pass retryFailedRebuild"
  );
  const schedule = findCallWithin(arm, "scheduleWhenRendererIdle");
  assert.ok(
    schedule,
    "retryFailedRebuild must re-arm through scheduleWhenRendererIdle()"
  );
  const run = propertyInitializer(schedule, "run");
  assert.ok(
    run && ts.isIdentifier(run) && run.text === "rerunMaintenance",
    "the re-arm must run rerunMaintenance, which waits for the pass in flight instead of superseding it"
  );
  const flips = findCall(RUNTIME_PATH, "subscribeParsePolicyFlips");
  const listener = flips?.arguments[0];
  assert.ok(
    listener && ts.isIdentifier(listener) && listener.text === run.text,
    "flips must subscribe the same rerunMaintenance, so a flip and a re-arm share one queued pass"
  );
});

test("ISS-14472: owners derived by another pass cancel the pending failedRebuildReArm", () => {
  const call = findCall(RUNTIME_PATH, "subscribeAttributionOwnersDerived");
  const listener = call?.arguments[0];
  assert.ok(
    listener,
    "agent-capture-core.ts must subscribe to owners becoming derived"
  );
  let cancels = false;
  forEachNode(listener, (inner) => {
    if (
      ts.isCallExpression(inner) &&
      ts.isPropertyAccessExpression(inner.expression) &&
      inner.expression.name.text === "cancel" &&
      ts.isIdentifier(inner.expression.expression) &&
      inner.expression.expression.text === "failedRebuildReArm"
    ) {
      cancels = true;
    }
  });
  assert.ok(
    cancels,
    "the derived listener must cancel failedRebuildReArm, or its poll still fires a pass after owners are derived"
  );
});

test("ISS-14472: the rerun reads the runtime's maintenance generation", () => {
  const call = findCall(RUNTIME_PATH, "createParsePolicyMaintenanceRerun");
  assert.ok(call, "createParsePolicyMaintenanceRerun() call not found");
  const generation = propertyInitializer(call, "generation");
  assert.ok(
    generation &&
      ts.isArrowFunction(generation) &&
      ts.isIdentifier(generation.body) &&
      generation.body.text === "maintenanceGeneration",
    "the rerun's generation must read maintenanceGeneration"
  );
});

function findCreatePostBootMaintenanceCall(): ts.CallExpression | null {
  return findCall(RUNTIME_PATH, "createPostBootMaintenance");
}

function findCall(path: string, name: string): ts.CallExpression | null {
  const source = parseTypeScriptFile(path);
  let found: ts.CallExpression | null = null;
  forEachNode(source, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === name
    ) {
      found = node;
    }
  });
  return found;
}

function objectArgumentPropertyNames(call: ts.CallExpression): Set<string> {
  const names = new Set<string>();
  const argument = call.arguments[0];
  if (!(argument && ts.isObjectLiteralExpression(argument))) {
    return names;
  }
  for (const property of argument.properties) {
    if (property.name && ts.isIdentifier(property.name)) {
      names.add(property.name.text);
    }
  }
  return names;
}

function findPropertyInitializer(path: string, name: string): ts.Node | null {
  const source = parseTypeScriptFile(path);
  let found: ts.Node | null = null;
  forEachNode(source, (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name
    ) {
      found = node.initializer;
    }
  });
  return found;
}

function findCallWithin(root: ts.Node, name: string): ts.CallExpression | null {
  let found: ts.CallExpression | null = null;
  forEachNode(root, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === name
    ) {
      found = node;
    }
  });
  return found;
}

function propertyInitializer(
  call: ts.CallExpression,
  name: string
): ts.Expression | null {
  const argument = call.arguments[0];
  if (!(argument && ts.isObjectLiteralExpression(argument))) {
    return null;
  }
  for (const property of argument.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === name
    ) {
      return property.initializer;
    }
  }
  return null;
}

import assert from "node:assert/strict";
import { join } from "node:path";
import ts from "typescript6";
import { describe, test } from "vitest";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const REGISTRATION_MODULE = join(
  import.meta.dirname,
  "../src/main/ipc/desktop-ipc-registration.ts"
);

const COVERED_REGISTRARS = [
  "registerBinaryPathsIpcHandlers",
  "registerCloudControlIpcHandlers",
  "registerCostReconciliationIpcHandlers",
  "registerDeadEndTelemetryIpcHandlers",
  "registerLogsActivityIpcHandlers",
  "registerManagedKeyHintIpcHandlers",
  "registerDesktopAuthIpcHandlers",
  "registerOnboardingLocalStateIpcHandlers",
  "registerSettingsLocalDeviceIpcHandlers",
] as const;

const REGISTRATION_FUNCTION = "registerAllDesktopIpcHandlers";

const PROJECTOR_DEPS_BUILDER = "buildCloudReadReadinessProjectorDeps";

const RUNTIME_PROGRESS_BUILDER = "buildAgentDashboardRuntimeProgressGetters";
const PARSE_PROGRESS_BUILDER = "buildOnboardingParseProgressReader";
const TRANSCRIPT_REGISTRATION_FUNCTION = "registerDesktopTranscriptIpcHandlers";
const FORCE_SYNC_BUILDER = "buildTranscriptForceSyncOversized";

const LANE_ABSENT_STATUS = "transcriptSyncLaneAbsentStatus";
const TRANSCRIPT_IDENTITY_DEP = "getTranscriptComputeTargetId";

function registrationFunctionBody(root: ts.SourceFile): ts.Node {
  let found: ts.Node | undefined;
  forEachNode(root, (node) => {
    if (
      ts.isFunctionDeclaration(node) &&
      node.name?.text === REGISTRATION_FUNCTION &&
      node.body
    ) {
      found = node.body;
    }
  });
  if (!found) {
    throw new Error(
      `${REGISTRATION_FUNCTION} not found in desktop-ipc-registration.ts — the wiring guard is pointed at the wrong function`
    );
  }
  return found;
}

function namedFunctionBody(root: ts.SourceFile, name: string): ts.Node {
  let found: ts.Node | undefined;
  forEachNode(root, (node) => {
    if (
      ts.isFunctionDeclaration(node) &&
      node.name?.text === name &&
      node.body
    ) {
      found = node.body;
    }
  });
  if (!found) {
    throw new Error(
      `${name} not found in desktop-ipc-registration.ts — the wiring guard is pointed at the wrong function`
    );
  }
  return found;
}

function countDirectCalls(scope: ts.Node, calleeName: string): number {
  let count = 0;
  forEachNode(scope, (node) => {
    if (!ts.isCallExpression(node)) {
      return;
    }
    const callee = node.expression;
    if (ts.isIdentifier(callee) && callee.text === calleeName) {
      count += 1;
    }
  });
  return count;
}

function importedNames(root: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  forEachNode(root, (node) => {
    if (!ts.isImportSpecifier(node)) {
      return;
    }
    names.add(node.name.text);
  });
  return names;
}

function soleCallArgumentPropertyCallee(
  scope: ts.Node,
  calleeName: string
): string | null {
  let found: string | null = null;
  forEachNode(scope, (node) => {
    if (
      !(ts.isCallExpression(node) && ts.isIdentifier(node.expression)) ||
      node.expression.text !== calleeName
    ) {
      return;
    }
    const [argument] = node.arguments;
    if (
      argument &&
      ts.isCallExpression(argument) &&
      ts.isPropertyAccessExpression(argument.expression)
    ) {
      found = argument.expression.name.text;
    }
  });
  return found;
}

function soleCallArgumentPropertyName(
  scope: ts.Node,
  calleeName: string
): string | null {
  let found: string | null = null;
  forEachNode(scope, (node) => {
    if (
      !(ts.isCallExpression(node) && ts.isIdentifier(node.expression)) ||
      node.expression.text !== calleeName
    ) {
      return;
    }
    const [argument] = node.arguments;
    if (argument && ts.isPropertyAccessExpression(argument)) {
      found = argument.name.text;
    }
  });
  return found;
}

function soleCallArgumentCallee(
  scope: ts.Node,
  calleeName: string
): string | null {
  let found: string | null = null;
  forEachNode(scope, (node) => {
    if (
      !(ts.isCallExpression(node) && ts.isIdentifier(node.expression)) ||
      node.expression.text !== calleeName
    ) {
      return;
    }
    const [argument] = node.arguments;
    if (
      argument &&
      ts.isCallExpression(argument) &&
      ts.isIdentifier(argument.expression)
    ) {
      found = argument.expression.text;
    }
  });
  return found;
}

function depsPropertyMethodCall(
  scope: ts.Node,
  calleeName: string,
  propertyName: string
): { name: string; argumentCount: number } | null {
  let found: { name: string; argumentCount: number } | null = null;
  forEachNode(scope, (node) => {
    if (
      !(ts.isCallExpression(node) && ts.isIdentifier(node.expression)) ||
      node.expression.text !== calleeName
    ) {
      return;
    }
    for (const argument of node.arguments) {
      if (!ts.isObjectLiteralExpression(argument)) {
        continue;
      }
      for (const property of argument.properties) {
        if (
          !(
            ts.isPropertyAssignment(property) &&
            ts.isIdentifier(property.name) &&
            property.name.text === propertyName
          )
        ) {
          continue;
        }
        forEachNode(property.initializer, (inner) => {
          if (
            ts.isCallExpression(inner) &&
            ts.isPropertyAccessExpression(inner.expression)
          ) {
            found = {
              name: inner.expression.name.text,
              argumentCount: inner.arguments.length,
            };
          }
        });
      }
    }
  });
  return found;
}

describe("desktop IPC registration wiring (ISS-5300)", () => {
  const source = parseTypeScriptFile(REGISTRATION_MODULE);
  const bootScope = registrationFunctionBody(source);

  test("every covered registrar is imported by the composition root", () => {
    const imported = importedNames(source);
    const missing = COVERED_REGISTRARS.filter((name) => !imported.has(name));
    assert.deepEqual(
      missing,
      [],
      `composition root does not import: ${missing.join(", ")}`
    );
  });

  for (const registrar of COVERED_REGISTRARS) {
    test(`${registrar} is invoked exactly once at boot`, () => {
      const calls = countDirectCalls(bootScope, registrar);
      assert.equal(
        calls,
        1,
        `${registrar} is called ${calls} time(s) in desktop-ipc-registration.ts; expected exactly 1`
      );
    });
  }

  test("Settings uses the signed-in target resolver across disconnects", () => {
    const calls: string[] = [];
    forEachNode(
      registrationFunctionBody(parseTypeScriptFile(REGISTRATION_MODULE)),
      (node) => {
        if (
          !(ts.isCallExpression(node) && ts.isIdentifier(node.expression)) ||
          node.expression.text !== "registerSettingsLocalDeviceIpcHandlers"
        ) {
          return;
        }
        const [, deps] = node.arguments;
        assert.ok(deps && ts.isObjectLiteralExpression(deps));
        const targetGetter = deps.properties.find(
          (property) =>
            ts.isPropertyAssignment(property) &&
            ts.isIdentifier(property.name) &&
            property.name.text === "getComputeTargetId"
        );
        assert.ok(targetGetter && ts.isPropertyAssignment(targetGetter));
        assert.ok(ts.isPropertyAccessExpression(targetGetter.initializer));
        calls.push(targetGetter.initializer.name.text);
      }
    );
    assert.deepEqual(calls, ["getAuthenticatedComputeTargetId"]);
  });

  test("the readiness projector's getters come from the tested builder, never a literal here (ISS-6206)", () => {
    assert.ok(
      importedNames(source).has(PROJECTOR_DEPS_BUILDER),
      `composition root does not import ${PROJECTOR_DEPS_BUILDER}`
    );
    assert.equal(
      countDirectCalls(bootScope, "createCloudReadReadinessProjector"),
      1,
      "the readiness handler must come from the shared projector, not a second copy of its rules"
    );
    assert.equal(
      soleCallArgumentCallee(bootScope, "createCloudReadReadinessProjector"),
      PROJECTOR_DEPS_BUILDER,
      `the projector's deps must be built by ${PROJECTOR_DEPS_BUILDER}; an object literal here puts the binding back where no test can execute it`
    );
  });

  test("the no-lane transcript status is given this machine's identity, never a hardcoded null (ISS-7516)", () => {
    assert.ok(
      importedNames(source).has(LANE_ABSENT_STATUS),
      `composition root does not import ${LANE_ABSENT_STATUS}`
    );
    assert.equal(
      countDirectCalls(bootScope, LANE_ABSENT_STATUS),
      1,
      `${LANE_ABSENT_STATUS} must be the single source of the no-lane snapshot`
    );
    assert.equal(
      soleCallArgumentPropertyCallee(bootScope, LANE_ABSENT_STATUS),
      TRANSCRIPT_IDENTITY_DEP,
      `${LANE_ABSENT_STATUS} must be passed deps.${TRANSCRIPT_IDENTITY_DEP}(); a literal null makes the never-expected verdict unreachable on the metadata tier`
    );
  });

  test("the runtime and transcript-lane degradations come from the tested builders (ISS-8143)", () => {
    for (const { builder, scope, source: sourceGetter } of [
      {
        builder: RUNTIME_PROGRESS_BUILDER,
        scope: bootScope,
        source: "getAgentDashboardRuntime",
      },
      {
        builder: PARSE_PROGRESS_BUILDER,
        scope: bootScope,
        source: "getAgentDashboardRuntime",
      },
      {
        builder: FORCE_SYNC_BUILDER,
        scope: namedFunctionBody(source, TRANSCRIPT_REGISTRATION_FUNCTION),
        source: "getTranscriptSync",
      },
    ]) {
      assert.ok(
        importedNames(source).has(builder),
        `composition root does not import ${builder}`
      );
      assert.equal(
        countDirectCalls(scope, builder),
        1,
        `${builder} must be the single source of its degradation, not one of two copies`
      );
      assert.equal(
        soleCallArgumentPropertyName(scope, builder),
        sourceGetter,
        `${builder} must be handed deps.${sourceGetter}; a literal or a thunk over something else makes the live source unreachable`
      );
    }
  });

  test("the cloud-API bridge drops a rejected token through the session manager (ISS-9701)", () => {
    assert.equal(
      countDirectCalls(bootScope, "registerCloudApiFetchIpcHandler"),
      1,
      "the cloud-API bridge must be registered exactly once at boot"
    );
    assert.deepEqual(
      depsPropertyMethodCall(
        bootScope,
        "registerCloudApiFetchIpcHandler",
        "onUnauthorized"
      ),
      { name: "invalidateAccessToken", argumentCount: 1 },
      "the bridge's 401 handler must drop the session manager's cached access token, and must name the rejected token when it does; without the handler the renderer's refresh-and-retry has nothing fresher to retry with, and without the token a late 401 evicts a credential the server never refused"
    );
  });

  test("desktop auth hands the sign-in handback the real window (ISS-10412)", () => {
    assert.deepEqual(
      depsPropertyMethodCall(
        bootScope,
        "registerDesktopAuthIpcHandlers",
        "bringWindowToFront"
      ),
      { name: "returnFromBrowserSignIn", argumentCount: 0 },
      "the sign-in handback must show the desktop window; without this wire a successful browser authorization leaves the user in the browser, reading a page that tells them to return to an app that never comes forward"
    );
  });

  test("the counting walk sees call sites only — not prose, not imports", () => {
    assert.equal(countDirectCalls(bootScope, "deliberately"), 0);
    assert.equal(countDirectCalls(bootScope, "WebContents"), 0);
  });
});

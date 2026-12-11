import assert from "node:assert/strict";
import path from "node:path";
import type { ObjectLiteralExpression, SourceFile } from "typescript6";
import {
  isCallExpression,
  isIdentifier,
  isImportDeclaration,
  isNamedImports,
  isPropertyAssignment,
  isSpreadAssignment,
  isStringLiteral,
  SyntaxKind,
} from "typescript6";
import { test } from "vitest";
import { windowRevealSuppressedWebPreferences } from "../src/main/lifecycle/window-reveal-suppression.js";
import {
  countBrowserWindowConstructions,
  findBrowserWindowOptions,
  findWebPreferences,
  parseWindowSource,
  type RendererTrustBoundaryScan,
  scanDesktopSourceForRendererTrustBoundary,
  topLevelPropertyValueText,
} from "./helpers/window-source-ast.js";

const RENDERER_TRUST_BOUNDARY_MODULE =
  "main/lifecycle/create-desktop-browser-window.ts";

const MINIMUM_SWEPT_FILES_BY_SUBTREE: ReadonlyMap<string, number> = new Map([
  ["daemon", 29],
  ["main", 700],
  ["renderer", 400],
  ["server", 9],
  ["shared", 50],
]);

const MINIMUM_SWEPT_TSX_FILES = 200;

const MUST_BE_TRUE_KEYS = ["contextIsolation"] as const;

const MUST_BE_FALSE_KEYS = ["sandbox"] as const;

const MUST_BE_FALSE_IF_PRESENT_KEYS = [
  "nodeIntegration",
  "nodeIntegrationInWorker",
  "nodeIntegrationInSubFrames",
  "webviewTag",
  "allowRunningInsecureContent",
  "experimentalFeatures",
] as const;

const MUST_BE_TRUE_IF_PRESENT_KEYS = ["webSecurity"] as const;

const REVIEWED_NEUTRAL_KEYS = [
  "additionalArguments",
  "backgroundThrottling",
] as const;

const REVIEWED_PRELOAD_EXPRESSION = "options.preloadPath";

const TEXT_PINNED_KEYS = ["preload"] as const;

const SPREAD_CONTRIBUTABLE_KEYS: ReadonlySet<string> = new Set([
  "backgroundThrottling",
]);

const REVIEWED_WEB_PREFERENCES_KEYS: ReadonlySet<string> = new Set([
  ...MUST_BE_TRUE_KEYS,
  ...MUST_BE_FALSE_KEYS,
  ...MUST_BE_FALSE_IF_PRESENT_KEYS,
  ...MUST_BE_TRUE_IF_PRESENT_KEYS,
  ...TEXT_PINNED_KEYS,
  ...REVIEWED_NEUTRAL_KEYS,
]);

const ALLOWED_WEB_PREFERENCES_SPREADS: ReadonlyMap<string, string> = new Map([
  ["windowRevealSuppressedWebPreferences", "./window-reveal-suppression.js"],
]);

type WebPreferencesLiteral = {
  source: SourceFile;
  literal: ObjectLiteralExpression;
};

let cachedScan: RendererTrustBoundaryScan | undefined;

test("ISS-6710: window.ts constructs exactly one BrowserWindow, with webPreferences", () => {
  const source = parseWindowSource();
  const optionsLiterals = findBrowserWindowOptions(source);

  assert.equal(
    optionsLiterals.length,
    1,
    `expected exactly one new BrowserWindow({ ... }) in window.ts; found ${optionsLiterals.length}. A second window is a second trust boundary — guard it here before adding it.`
  );
  const constructions = countBrowserWindowConstructions(source);
  assert.equal(
    constructions,
    optionsLiterals.length,
    `window.ts constructs ${constructions} BrowserWindow(s) but only ${optionsLiterals.length} pass an inline options literal. This guard reads webPreferences off the literal, so a site whose options come from a variable, a helper call, or a spread cannot be reviewed here — inline them.`
  );
  assert.ok(
    findWebPreferences(optionsLiterals[0]),
    "new BrowserWindow({ ... }) must pass an inline webPreferences object literal; this guard cannot read one assembled elsewhere"
  );
});

test("ISS-6710: window.ts is the only module that opens a renderer trust boundary", () => {
  const scan = sweep();

  for (const [subtree, floor] of MINIMUM_SWEPT_FILES_BY_SUBTREE) {
    const swept = scan.scannedModules.filter((module) =>
      module.startsWith(`${subtree}${path.sep}`)
    ).length;
    assert.ok(
      swept >= floor,
      `the sweep visited only ${swept} files under src/${subtree} (floor ${floor}). Every assertion in this suite is a statement about what that walk FOUND, so a subtree the walk stopped reaching reports no violations for the same reason a clean one does.`
    );
  }
  const sweptTsx = scan.scannedModules.filter((module) =>
    module.endsWith(".tsx")
  ).length;
  assert.ok(
    sweptTsx >= MINIMUM_SWEPT_TSX_FILES,
    `the sweep visited only ${sweptTsx} .tsx files (floor ${MINIMUM_SWEPT_TSX_FILES}). Narrowing the walk's extension filter drops files from this guard's population without emptying it, which no total-count floor can see.`
  );

  assert.deepEqual(
    [
      ...new Set(
        scan.scannedModules.map((module) => module.split(path.sep)[0])
      ),
    ],
    [...MINIMUM_SWEPT_FILES_BY_SUBTREE.keys()],
    "the top-level directories under src no longer match the floors above. Add the new one to MINIMUM_SWEPT_FILES_BY_SUBTREE (or drop the stale entry) — an unfloored subtree is one the sweep can silently stop reaching."
  );

  assert.deepEqual(
    scan.browserWindowModules,
    [RENDERER_TRUST_BOUNDARY_MODULE],
    `a new BrowserWindow appeared outside src/${RENDERER_TRUST_BOUNDARY_MODULE}. Every window carries its own webPreferences, so a second construction site needs its own guard before it ships — this suite only pins one.`
  );

  assert.deepEqual(
    [...new Set(scan.webPreferences.map((found) => found.module))],
    [RENDERER_TRUST_BOUNDARY_MODULE],
    `a webPreferences literal appeared outside src/${RENDERER_TRUST_BOUNDARY_MODULE}. It does not take a new BrowserWindow to hand a renderer different preferences — setWindowOpenHandler's overrideBrowserWindowOptions is enough — so a literal in a sibling module is an unreviewed trust boundary.`
  );
});

test("ISS-6710: contextIsolation is on and no weakening key is set", () => {
  const literals = sweep().webPreferences;
  assert.ok(
    literals.length > 0,
    "no webPreferences object literal found anywhere under src — the sweep reached nothing, so nothing below is being checked"
  );

  const violations = literals.flatMap((found) =>
    [...readPropertyAssignments(found.literal, found.source)].flatMap(
      ([key, value]) => {
        const violation = webPreferenceViolation(found.module, key, value);
        return violation === null ? [] : [violation];
      }
    )
  );
  assert.deepEqual(violations, [], violations.join("\n"));

  const constructed = readWebPreferences();
  const assignments = readPropertyAssignments(
    constructed.literal,
    constructed.source
  );
  for (const key of MUST_BE_TRUE_KEYS) {
    assert.equal(
      assignments.get(key),
      true,
      `webPreferences.${key} must be present and literally \`true\` (got ${describeValue(assignments.get(key))}). With sandbox: false the preload runs with Node privileges — lowering this is an RCE surface, not a preference.`
    );
  }
  for (const key of MUST_BE_FALSE_KEYS) {
    assert.equal(
      assignments.get(key),
      false,
      `webPreferences.${key} must be present and literally \`false\` (got ${describeValue(assignments.get(key))}). The preload resolves Electron through createRequire, which a sandboxed preload cannot do, and the contextIsolation message above states a severity that is only true while this is false — so this value is read by other assertions and cannot be left implicit.`
    );
  }
});

test("ISS-6710: exactly one webPreferences names a preload, with the reviewed expression", () => {
  const named = sweep()
    .webPreferences.map((found) => ({
      module: found.module,
      value: topLevelPropertyValueText(found.literal, "preload", found.source),
    }))
    .filter((entry) => entry.value !== undefined)
    .map((entry) => `${entry.module}: ${entry.value}`);

  assert.deepEqual(
    named,
    [`${RENDERER_TRUST_BOUNDARY_MODULE}: ${REVIEWED_PRELOAD_EXPRESSION}`],
    `${named.join("\n")}\nUnder sandbox: false the preload runs with Node privileges, so which file is named is a statement about trust, not configuration. Exactly one webPreferences in the tree may name one, in src/${RENDERER_TRUST_BOUNDARY_MODULE}, and it must be \`${REVIEWED_PRELOAD_EXPRESSION}\`.`
  );
});

test("ISS-6710: only reviewed helpers are spread into webPreferences", () => {
  const spreads = sweep().webPreferences.flatMap((found) =>
    found.literal.properties
      .filter(isSpreadAssignment)
      .map((property) => ({ ...found, property }))
  );

  assert.equal(
    spreads.length,
    ALLOWED_WEB_PREFERENCES_SPREADS.size,
    `expected ${ALLOWED_WEB_PREFERENCES_SPREADS.size} spread(s) into webPreferences across the tree; found ${spreads.length}. A spread that disappeared makes every check below vacuous, and one that appeared is an unreviewed hole in the key allow-list.`
  );

  for (const { module, source, property } of spreads) {
    const callee = property.expression;
    assert.ok(
      isCallExpression(callee) && isIdentifier(callee.expression),
      `${module} spreads \`${property.expression.getText(source)}\` into webPreferences, which is not a direct call to a named helper. A spread can contribute ANY key, so the key allow-list in this file only means something while every spread is one this suite also drives.`
    );
    const name = callee.expression.text;
    assert.ok(
      ALLOWED_WEB_PREFERENCES_SPREADS.has(name),
      `${module} spreads \`${name}(...)\` into webPreferences, which is not on the reviewed spread list in this file. Add it here AND assert its output against the same key policy, or inline the keys.`
    );
    assert.deepEqual(
      importedBindingFor(source, name),
      { module: ALLOWED_WEB_PREFERENCES_SPREADS.get(name), exportedName: name },
      `${module} spreads \`${name}(...)\`, but that local name is not the \`${name}\` export of ${ALLOWED_WEB_PREFERENCES_SPREADS.get(name)} — it is bound to a different export, a different module, or nothing this guard can resolve. The behavioral half below drives the reviewed export, so it would be checking a different function than the one that ships.`
    );
  }
});

test("ISS-6710: the spread helper cannot contribute a weakening key", () => {
  const contributed = [true, false].flatMap((suppressed) =>
    Object.entries(windowRevealSuppressedWebPreferences(suppressed)).map(
      ([key, value]) =>
        ({
          origin: `windowRevealSuppressedWebPreferences(${suppressed})`,
          key,
          value,
        }) as const
    )
  );
  const violations = contributed.flatMap(({ origin, key, value }) => {
    const violation = webPreferenceViolation(
      origin,
      key,
      normalizeValue(value)
    );
    return violation === null ? [] : [violation];
  });
  assert.deepEqual(violations, [], violations.join("\n"));

  const unspreadable = contributed
    .filter(({ key }) => !SPREAD_CONTRIBUTABLE_KEYS.has(key))
    .map(({ origin, key }) => `${origin} contributes webPreferences.${key}`);
  assert.deepEqual(
    unspreadable,
    [],
    `${unspreadable.join("\n")}\nA spread lands last and overrides the literal, so it may only contribute keys whose safety does not depend on the exact expression written in window.ts.`
  );
});

function readWebPreferences(): WebPreferencesLiteral {
  const source = parseWindowSource();
  const [options] = findBrowserWindowOptions(source);
  if (!options) {
    throw new Error("expected a new BrowserWindow({ ... }) call in window.ts");
  }
  const literal = findWebPreferences(options);
  if (!literal) {
    throw new Error("expected new BrowserWindow({ webPreferences: { ... } })");
  }
  return { source, literal };
}

function webPreferenceViolation(
  origin: string,
  key: string,
  value: boolean | "other"
): string | null {
  if (!REVIEWED_WEB_PREFERENCES_KEYS.has(key)) {
    return `${origin} sets webPreferences.${key}, which is not on the reviewed key list in this file. Electron has several flags that lower the renderer trust boundary; classify this one (must-be-true / must-be-false-if-present / reviewed-neutral) before shipping it.`;
  }
  if (
    MUST_BE_TRUE_KEYS.some((required) => required === key) ||
    MUST_BE_TRUE_IF_PRESENT_KEYS.some((required) => required === key)
  ) {
    return value === true
      ? null
      : `${origin} sets webPreferences.${key} to ${describeValue(value)}; this key must be literally \`true\` wherever it is written`;
  }
  if (
    MUST_BE_FALSE_KEYS.some((forbidden) => forbidden === key) ||
    MUST_BE_FALSE_IF_PRESENT_KEYS.some((forbidden) => forbidden === key)
  ) {
    return value === false
      ? null
      : `${origin} sets webPreferences.${key} to ${describeValue(value)}; this key must be literally \`false\` wherever it is written`;
  }
  return null;
}

function sweep(): RendererTrustBoundaryScan {
  cachedScan ??= scanDesktopSourceForRendererTrustBoundary();
  return cachedScan;
}

function readPropertyAssignments(
  literal: ObjectLiteralExpression,
  source: SourceFile
): Map<string, boolean | "other"> {
  const assignments = new Map<string, boolean | "other">();
  for (const property of literal.properties) {
    if (isSpreadAssignment(property)) {
      continue;
    }
    if (!(isPropertyAssignment(property) && isIdentifier(property.name))) {
      throw new Error(
        `webPreferences contains \`${property.getText(source)}\`, which is not a plain \`key: value\` property. This guard reads initializers structurally and cannot classify that spelling.`
      );
    }
    assignments.set(
      property.name.text,
      normalizeKind(property.initializer.kind)
    );
  }
  return assignments;
}

function normalizeKind(kind: SyntaxKind): boolean | "other" {
  if (kind === SyntaxKind.TrueKeyword) {
    return true;
  }
  if (kind === SyntaxKind.FalseKeyword) {
    return false;
  }
  return "other";
}

function normalizeValue(value: unknown): boolean | "other" {
  if (value === true) {
    return true;
  }
  if (value === false) {
    return false;
  }
  return "other";
}

function importedBindingFor(
  source: SourceFile,
  name: string
): { module: string; exportedName: string } | undefined {
  for (const statement of source.statements) {
    if (!(isImportDeclaration(statement) && statement.importClause)) {
      continue;
    }
    const bindings = statement.importClause.namedBindings;
    if (!(bindings && isNamedImports(bindings))) {
      continue;
    }
    const specifier = bindings.elements.find(
      (element) => element.name.text === name
    );
    if (specifier && isStringLiteral(statement.moduleSpecifier)) {
      return {
        module: statement.moduleSpecifier.text,
        exportedName: specifier.propertyName?.text ?? specifier.name.text,
      };
    }
  }
  return undefined;
}

function describeValue(value: boolean | "other" | undefined): string {
  if (value === undefined) {
    return "absent";
  }
  return value === "other" ? "a non-boolean expression" : String(value);
}

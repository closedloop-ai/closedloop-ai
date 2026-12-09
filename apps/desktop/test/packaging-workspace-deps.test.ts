import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { describe, test } from "vitest";
import {
  DESKTOP_RUNTIME_CLOSURE,
  isWorkspaceProtocolSpec,
  resolveWorkspaceDependencyTarget,
} from "../scripts/packaging-workspace-deps.mjs";
import {
  MAIN_VITE_CONFIG,
  WORKSPACE_INLINE_BINDING,
  workspaceInlinePackages,
} from "./helpers/main-vite-workspace-inline.js";

const REPO_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  ".."
);

describe("ISS-5303: the Desktop runtime closure SSOT", () => {
  test("names at least one member, so every consumer loop has something to do", () => {
    assert.ok(DESKTOP_RUNTIME_CLOSURE.length > 0);
  });

  test("each entry's packageDir really holds a package of that packageName", () => {
    for (const member of DESKTOP_RUNTIME_CLOSURE) {
      const manifestPath = join(
        REPO_ROOT,
        "packages",
        member.packageDir,
        "package.json"
      );
      const manifest: { name?: string } = JSON.parse(
        readFileSync(manifestPath, "utf8")
      );

      assert.equal(
        manifest.name,
        member.packageName,
        `packages/${member.packageDir} does not publish ${member.packageName}`
      );
    }
  });
});

describe("ISS-5303: resolveWorkspaceDependencyTarget", () => {
  test("a link: spec installs under the dependency key", () => {
    assert.equal(
      resolveWorkspaceDependencyTarget("@repo/api", "link:../../packages/api"),
      "@repo/api"
    );
  });

  test("a `workspace:*` range installs under the dependency key", () => {
    assert.equal(
      resolveWorkspaceDependencyTarget("@repo/lib", "workspace:*"),
      "@repo/lib"
    );
  });

  test("a caret range installs under the dependency key", () => {
    assert.equal(
      resolveWorkspaceDependencyTarget("@repo/lib", "workspace:^1.2.3"),
      "@repo/lib"
    );
  });

  test("a tilde range installs under the dependency key", () => {
    assert.equal(
      resolveWorkspaceDependencyTarget("@repo/lib", "workspace:~1.2.3"),
      "@repo/lib"
    );
  });

  test("a bare version range installs under the dependency key", () => {
    assert.equal(
      resolveWorkspaceDependencyTarget("@repo/lib", "workspace:1.2.3"),
      "@repo/lib"
    );
  });

  test("an empty range installs under the dependency key", () => {
    assert.equal(
      resolveWorkspaceDependencyTarget("@repo/lib", "workspace:"),
      "@repo/lib"
    );
  });

  test("a scoped alias resolves to the aliased target, not the key", () => {
    assert.equal(
      resolveWorkspaceDependencyTarget(
        "shared",
        "workspace:@repo/shared-platform@*"
      ),
      "@repo/shared-platform"
    );
  });

  test("a scoped alias under its own name still resolves to the package name", () => {
    assert.equal(
      resolveWorkspaceDependencyTarget(
        "@repo/shared-platform",
        "workspace:@repo/shared-platform@^1.0.0"
      ),
      "@repo/shared-platform"
    );
  });

  test("an unscoped alias resolves to the aliased target", () => {
    assert.equal(
      resolveWorkspaceDependencyTarget("alias", "workspace:real-name@^2.0.0"),
      "real-name"
    );
  });

  test("a scoped alias with no version keeps its leading @", () => {
    assert.equal(
      resolveWorkspaceDependencyTarget("alias", "workspace:@repo/thing"),
      "@repo/thing"
    );
  });
});

describe("ISS-5303: isWorkspaceProtocolSpec", () => {
  test("accepts a workspace: spec", () => {
    assert.equal(isWorkspaceProtocolSpec("workspace:*"), true);
  });

  test("accepts a link: spec", () => {
    assert.equal(isWorkspaceProtocolSpec("link:../../packages/api"), true);
  });

  test("rejects a plain registry range", () => {
    assert.equal(isWorkspaceProtocolSpec("^1.2.3"), false);
  });

  test("rejects a prefix that merely starts with the protocol word", () => {
    assert.equal(isWorkspaceProtocolSpec("workspaces:*"), false);
  });

  test("rejects a non-string spec", () => {
    assert.equal(isWorkspaceProtocolSpec(undefined), false);
    assert.equal(isWorkspaceProtocolSpec(null), false);
    assert.equal(isWorkspaceProtocolSpec(42), false);
    assert.equal(isWorkspaceProtocolSpec({ spec: "workspace:*" }), false);
  });
});

describe("FEA-1859/ISS-7383: the session-trace runtime-import contract", () => {
  test("the packages that carry the derivation helper stay out of the packed runtime closure", () => {
    const inlined = workspaceInlinePackages(join(REPO_ROOT, "apps", "desktop"));

    assert.ok(
      inlined.length > 0,
      `no ${WORKSPACE_INLINE_BINDING} array was parsed out of ${MAIN_VITE_CONFIG} — the config was renamed or restructured, and every assertion below would pass over an empty list`
    );

    assert.ok(
      inlined.includes(DERIVATION_HELPER_PACKAGE),
      `${MAIN_VITE_CONFIG} no longer inlines ${DERIVATION_HELPER_PACKAGE}, which is the package ${SESSION_TRACE_DERIVATION_SPECIFIER} resolves to — it has no build output to externalize to, so packaged main fails at require time`
    );

    for (const packageName of inlined) {
      assert.equal(
        closureDirFor(packageName),
        undefined,
        `${packageName} is bundled from source by the main build, so packing it would ship a second copy whose files the asar's imports never resolve to`
      );
    }

    assert.equal(
      closureDirFor(PACKED_CLOSURE_MEMBER),
      "telemetry-contract",
      "the closure no longer packs its one known member, so the assertions above are comparing against nothing"
    );
  });

  test("the derivation helper's package ships no built entry point to reach into", () => {
    const derivationPackage = readManifest("packages/lib/package.json");

    for (const field of BUILT_ENTRY_POINT_FIELDS) {
      assert.ok(
        !(field in derivationPackage),
        `packages/lib declares "${field}", so it now resolves to built output — desktop main imports it from source on the assumption there is none, and the packaging closure excludes it on the same assumption`
      );
    }
    assert.equal(
      derivationPackage.scripts?.build,
      undefined,
      "packages/lib gained a build script; a built artifact is exactly what the packaged app cannot resolve"
    );

    const packedPackage = readManifest(
      "packages/telemetry-contract/package.json"
    );
    assert.ok(
      "exports" in packedPackage,
      "the pre-built comparison member stopped declaring `exports`, so the absence asserted above no longer distinguishes anything"
    );
  });

  test("desktop main imports the derivation helper from source, with no built-output reach-in", () => {
    const specifiers = importedModuleSpecifiers(
      "src/main/database/session-trace.ts"
    );

    assert.ok(
      specifiers.length > 0,
      "no import was resolved out of session-trace.ts — the parse found nothing, so both assertions below would pass vacuously"
    );
    assert.ok(
      specifiers.includes(SESSION_TRACE_DERIVATION_SPECIFIER),
      `session-trace.ts no longer imports ${SESSION_TRACE_DERIVATION_SPECIFIER}; if the helper moved, this guard and lint-staged.config.js must follow it`
    );
    const reachIns = specifiers.filter((specifier) =>
      specifier.includes(BUILT_OUTPUT_SEGMENT)
    );
    assert.deepEqual(
      reachIns,
      [],
      `session-trace.ts imports ${reachIns.join(", ")} — built output the packaged asar does not carry, which fails at require time in the packaged app and nowhere else`
    );
  });

  test("the derivation helper and its transitive imports actually LOAD", async () => {
    const derivation = await import(SESSION_TRACE_DERIVATION_SPECIFIER);

    const required = namedValueImportsFrom(
      "src/main/database/session-trace.ts",
      SESSION_TRACE_DERIVATION_SPECIFIER
    );
    assert.ok(
      required.length > 0,
      `no named import of ${SESSION_TRACE_DERIVATION_SPECIFIER} was resolved out of session-trace.ts — the parse found nothing, so the assertion below would pass vacuously`
    );

    const unresolved = required.filter((name) => !(name in derivation));
    assert.deepEqual(
      unresolved,
      [],
      `${SESSION_TRACE_DERIVATION_SPECIFIER} loaded but exports no ${unresolved.join(", ")} — desktop main destructures those bindings at module scope, so the packaged app throws at require time`
    );

    const helperReachIns = importedModuleSpecifiersOf(
      DERIVATION_HELPER_MODULE
    ).filter((specifier) => specifier.includes(BUILT_OUTPUT_SEGMENT));
    assert.deepEqual(
      helperReachIns,
      [],
      `${DERIVATION_HELPER_MODULE} imports ${helperReachIns.join(", ")} — built output the packaged asar does not carry. It resolves here only because a dev tree has those directories built.`
    );
  });
});

const DERIVATION_HELPER_PACKAGE = "@repo/lib";

const DERIVATION_HELPER_MODULE = "packages/lib/session-trace/derivation.ts";

const PACKED_CLOSURE_MEMBER = "@closedloop-ai/telemetry-contract";

const BUILT_ENTRY_POINT_FIELDS = ["main", "module", "exports", "bin"] as const;

const SESSION_TRACE_DERIVATION_SPECIFIER = "@repo/lib/session-trace/derivation";

const BUILT_OUTPUT_SEGMENT = "/dist/";

function closureDirFor(packageName: string): string | undefined {
  return DESKTOP_RUNTIME_CLOSURE.find(
    (entry: { packageName: string; packageDir: string }) =>
      entry.packageName === packageName
  )?.packageDir;
}

function readManifest(
  repoRelativePath: string
): Record<string, unknown> & { scripts?: Record<string, string> } {
  return JSON.parse(readFileSync(join(REPO_ROOT, repoRelativePath), "utf8"));
}

function namedValueImportsFrom(
  desktopRelativePath: string,
  specifier: string
): string[] {
  const names: string[] = [];
  for (const statement of parseDesktopFile(desktopRelativePath).statements) {
    if (
      !(
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteralLike(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === specifier
      )
    ) {
      continue;
    }
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly || !clause.namedBindings) {
      continue;
    }
    if (!ts.isNamedImports(clause.namedBindings)) {
      continue;
    }
    for (const element of clause.namedBindings.elements) {
      if (!element.isTypeOnly) {
        names.push(element.name.text);
      }
    }
  }
  return names;
}

function parseDesktopFile(desktopRelativePath: string): ts.SourceFile {
  return parseRepoFile(join("apps", "desktop", desktopRelativePath));
}

function parseRepoFile(repoRelativePath: string): ts.SourceFile {
  const absolute = join(REPO_ROOT, repoRelativePath);
  return ts.createSourceFile(
    absolute,
    readFileSync(absolute, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
}

function importedModuleSpecifiersOf(repoRelativePath: string): string[] {
  const specifiers: string[] = [];
  for (const statement of parseRepoFile(repoRelativePath).statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteralLike(statement.moduleSpecifier)
    ) {
      specifiers.push(statement.moduleSpecifier.text);
    }
  }
  return specifiers;
}

function importedModuleSpecifiers(desktopRelativePath: string): string[] {
  const sourceFile = parseDesktopFile(desktopRelativePath);
  const specifiers: string[] = [];
  for (const statement of sourceFile.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteralLike(statement.moduleSpecifier)
    ) {
      specifiers.push(statement.moduleSpecifier.text);
    }
  }
  return specifiers;
}

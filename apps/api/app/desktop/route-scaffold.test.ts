import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));

const BodyReader = {
  Gzip: "readBoundedMaybeGzipJsonBody",
  Plain: "readBoundedJsonBody",
} as const;
type BodyReader = (typeof BodyReader)[keyof typeof BodyReader];

type ScaffoldExpectation = {
  bodyReader: BodyReader;
  sharedComputeTargetIdGate: boolean;
};

const EXPECTED_SCAFFOLD: Record<string, ScaffoldExpectation> = {
  "agent-sessions/invocations/sync/route.ts": {
    bodyReader: BodyReader.Plain,
    sharedComputeTargetIdGate: false,
  },
  "agent-sessions/sync/route.ts": {
    bodyReader: BodyReader.Gzip,
    sharedComputeTargetIdGate: true,
  },
  "analytics/route.ts": {
    bodyReader: BodyReader.Plain,
    sharedComputeTargetIdGate: true,
  },
  "claude-code-telemetry/sync/route.ts": {
    bodyReader: BodyReader.Plain,
    sharedComputeTargetIdGate: true,
  },
  "components/sync/route.ts": {
    bodyReader: BodyReader.Plain,
    sharedComputeTargetIdGate: true,
  },
  "telemetry/route.ts": {
    bodyReader: BodyReader.Plain,
    sharedComputeTargetIdGate: true,
  },
};

const INLINE_BODY_SCAFFOLD_IMPORTS = [
  "logRequestBodyOverCap",
  "readCappedRequestText",
  "requestBodyTruncationError",
] as const;

describe("desktop write-lane routes stay on the shared scaffold", () => {
  it("covers every write-lane route, gate-sharing or not", () => {
    const writeLane = collectWriteLaneRouteModules();

    expect(writeLane.length).toBeGreaterThan(0);
    for (const module of writeLane) {
      expect(
        EXPECTED_SCAFFOLD[module],
        `${module} is a compute-target route on route-helpers but this guard does not describe it`
      ).toBeDefined();
    }
    expect(writeLane).toEqual(Object.keys(EXPECTED_SCAFFOLD).sort());
  });

  it("imports each route's scaffold from route-helpers", () => {
    for (const [module, expected] of Object.entries(EXPECTED_SCAFFOLD)) {
      const imports = collectImports(join(HERE, module));
      const fromHelpers = imports
        .filter((entry) => entry.specifier.endsWith("route-helpers"))
        .flatMap((entry) => entry.names);

      expect(
        fromHelpers,
        `${module} no longer reads its body through the shared scaffold`
      ).toContain(expected.bodyReader);
      expect(
        fromHelpers.includes("requireComputeTargetId"),
        `${module} compute-target gate disagrees with this guard`
      ).toBe(expected.sharedComputeTargetIdGate);
    }
  });

  it("keeps the body scaffold out of every desktop route", () => {
    const modules = collectRouteModules(HERE);

    expect(modules.length).toBeGreaterThan(
      Object.keys(EXPECTED_SCAFFOLD).length
    );
    for (const module of modules) {
      const imported = new Set(
        collectImports(join(HERE, module)).flatMap((entry) => entry.names)
      );
      for (const name of INLINE_BODY_SCAFFOLD_IMPORTS) {
        expect(
          imported.has(name),
          `${module} imports ${name}; the body scaffold has been re-inlined instead of shared`
        ).toBe(false);
      }
    }
  });
});

function collectWriteLaneRouteModules(): string[] {
  return collectRouteModules(HERE).filter((module) => {
    const file = join(HERE, module);
    const imports = collectImports(file);
    if (!imports.some((entry) => entry.specifier.endsWith("route-helpers"))) {
      return false;
    }
    return (
      imports
        .flatMap((entry) => entry.names)
        .includes("requireComputeTargetId") || namesComputeTargetId(file)
    );
  });
}

function namesComputeTargetId(file: string): boolean {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );

  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) {
      return;
    }
    if (ts.isStringLiteral(node) && node.text === "computeTargetId") {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function collectRouteModules(directory: string): string[] {
  const modules: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) {
      modules.push(...collectRouteModules(absolute));
      continue;
    }
    if (entry.name === "route.ts") {
      modules.push(relative(HERE, absolute).split(sep).join("/"));
    }
  }
  return modules.sort();
}

function collectImports(
  file: string
): { specifier: string; names: string[] }[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );

  const imports: { specifier: string; names: string[] }[] = [];
  for (const statement of source.statements) {
    if (
      !(
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier)
      )
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    const names =
      bindings && ts.isNamedImports(bindings)
        ? bindings.elements.map((element) => element.name.text)
        : [];
    imports.push({ specifier: statement.moduleSpecifier.text, names });
  }
  return imports;
}

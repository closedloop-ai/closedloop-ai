import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  identifierNamesIn,
  importsOf,
  parseSourceFileAt,
  unshadowedReferencesTo,
} from "@repo/app/shared/testing/source-ast";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let workDir: string;

beforeAll(() => {
  workDir = mkdtempSync(join(tmpdir(), "source-ast-"));
});

afterAll(() => {
  rmSync(workDir, { force: true, recursive: true });
});

describe("importsOf", () => {
  it("reports literal static, re-export, dynamic, and require specifiers by value", () => {
    const edges = importsOf(
      parseSourceFileAt(
        writeModule(
          "literal-edges.ts",
          [
            'import { a as renamed } from "./static";',
            'export { b } from "./re-export";',
            'const dynamic = () => import("./dynamic");',
            'const required = require("./required");',
          ].join("\n")
        )
      )
    );

    expect(edges).toEqual([
      { computed: false, names: ["a"], specifier: "./static" },
      { computed: false, names: [], specifier: "./re-export" },
      { computed: false, names: [], specifier: "./dynamic" },
      { computed: false, names: [], specifier: "./required" },
    ]);
  });

  it("reports a computed dynamic import as an edge, so a no-edges guard cannot be sidestepped by not writing a literal", () => {
    const edges = importsOf(
      parseSourceFileAt(
        writeModule(
          "computed-import.ts",
          [
            'const moduleName = "@repo/design-system/components/ui/skeleton";',
            "const load = () => import(moduleName);",
          ].join("\n")
        )
      )
    );

    expect(edges).toEqual([
      { computed: true, names: [], specifier: "moduleName" },
    ]);
  });

  it("reports a computed require as an edge", () => {
    const edges = importsOf(
      parseSourceFileAt(
        writeModule(
          "computed-require.ts",
          [
            'const moduleName = "node:fs";',
            "const loaded = require(moduleName);",
          ].join("\n")
        )
      )
    );

    expect(edges).toEqual([
      { computed: true, names: [], specifier: "moduleName" },
    ]);
  });

  it("reports a concatenated specifier as an edge", () => {
    const edges = importsOf(
      parseSourceFileAt(
        writeModule(
          "concatenated-import.ts",
          [
            'const slice = "sessions";',
            'const load = () => import("./" + slice);',
          ].join("\n")
        )
      )
    );

    expect(edges).toEqual([
      { computed: true, names: [], specifier: '"./" + slice' },
    ]);
  });

  it("resolves a substitution-free template specifier to its value", () => {
    const edges = importsOf(
      parseSourceFileAt(
        writeModule(
          "template-import.ts",
          "const load = () => import(`./templated`);"
        )
      )
    );

    expect(edges).toEqual([
      { computed: false, names: [], specifier: "./templated" },
    ]);
  });

  it("treats a specifier-less export as no edge at all", () => {
    const edges = importsOf(
      parseSourceFileAt(
        writeModule(
          "no-edges.ts",
          ["const value = 1;", "export { value };"].join("\n")
        )
      )
    );

    expect(edges).toEqual([]);
  });
});

/**
 * `unshadowedReferencesTo` is the primitive under every "this module must not
 * touch global X" guard. Over-reporting is as damaging as under-reporting
 * there: a guard that fails a module for writing `metadata.process`, or for
 * declaring its own `process`, teaches its author to reword rather than to fix
 * (whitlockk review on PR #7206, ISS-10191).
 */
describe("unshadowedReferencesTo", () => {
  const GUARDED = new Set(["env", "ipcRenderer", "process"]);
  const namesIn = (fileName: string, lines: string[]): string[] =>
    unshadowedReferencesTo(
      parseSourceFileAt(writeModule(fileName, lines.join("\n"))),
      GUARDED
    );

  it("keeps the object of a property access and drops the member name", () => {
    const sourceFile = parseSourceFileAt(
      writeModule("property-access.ts", "const mode = process.env.NODE_ENV;")
    );

    expect(unshadowedReferencesTo(sourceFile, GUARDED)).toEqual(["process"]);
    // The raw walk cannot tell `process.env` from an `env` member of anything else.
    expect(identifierNamesIn(sourceFile)).toContain("env");
  });

  it("drops a property and a type field named after a global", () => {
    expect(
      namesIn("member-collision.ts", [
        "type Metadata = { process: string };",
        "const read = (metadata: Metadata) => metadata.process;",
      ])
    ).not.toContain("process");
  });

  it("keeps a shorthand property and an export specifier that read the global", () => {
    expect(
      namesIn("shorthand-global.ts", ["export const bundle = { process };"])
    ).toContain("process");
    expect(
      namesIn("export-specifier-global.ts", ["export { process };"])
    ).toContain("process");
  });

  it("keeps an identifier in a computed key, where the brackets make it a read of the binding", () => {
    expect(
      namesIn("computed-key-identifier.ts", [
        "const value = 1;",
        "export const bundle = { [process]: value };",
      ])
    ).toContain("process");
  });

  it("keeps the object of a property-access computed key and drops its member name", () => {
    const names = namesIn("computed-key-property-access.ts", [
      "export const bundle = { [process.env]: 1 };",
    ]);

    expect(names).toContain("process");
    expect(names).not.toContain("env");
  });

  it("keeps an identifier in a computed METHOD name, not only a computed property key", () => {
    expect(
      namesIn("computed-method-name.ts", [
        "export class Bundle {",
        "  [process]() {}",
        "}",
      ])
    ).toContain("process");
  });

  it("reports no reference for a LITERAL computed key, which names a member rather than reading a binding", () => {
    expect(
      namesIn("computed-key-literal.ts", [
        'export const bundle = { ["process"]: 1, [0]: 2 };',
      ])
    ).not.toContain("process");
  });

  it("drops a global the module shadows with its own binding", () => {
    expect(
      namesIn("module-shadow.ts", [
        "const process = { cwd: () => '/' };",
        "export const cwd = process.cwd();",
        "export const bundle = { process };",
      ])
    ).toEqual([]);
  });

  it("drops a parameter shadow but keeps a global read outside that scope", () => {
    expect(
      namesIn("parameter-shadow.ts", [
        "export const cwdOf = (process: { cwd(): string }) => process.cwd();",
      ])
    ).toEqual([]);
    expect(
      namesIn("parameter-shadow-and-global.ts", [
        "export const cwdOf = (process: { cwd(): string }) => process.cwd();",
        "export const mode = process.env.NODE_ENV;",
      ])
    ).toEqual(["process"]);
  });

  it("keeps an imported binding, which is a module coupling rather than a shadow", () => {
    expect(
      namesIn("imported-binding.ts", [
        'import { ipcRenderer } from "electron";',
        "export const send = () => ipcRenderer.send('ping');",
      ])
    ).toContain("ipcRenderer");
  });

  it("keeps an ambient declaration, which describes the real global", () => {
    expect(
      namesIn("declare-const.ts", [
        "declare const process: { env: Record<string, string> };",
        "export const mode = process.env.NODE_ENV;",
      ])
    ).toContain("process");
    expect(
      namesIn("declare-global.ts", [
        "declare global {",
        "  var process: { env: Record<string, string> };",
        "}",
        "export const mode = process.env.NODE_ENV;",
      ])
    ).toContain("process");
  });

  it("keeps a local that copies the same-named member, which still reads the global", () => {
    expect(
      namesIn("alias-global.ts", [
        "const process = globalThis.process;",
        "export const mode = process.env.NODE_ENV;",
      ])
    ).toContain("process");
    expect(
      namesIn("alias-global-element.ts", [
        'const process = globalThis["process"];',
        "export const mode = process.env.NODE_ENV;",
      ])
    ).toContain("process");
    expect(
      namesIn("destructure-global.ts", [
        "const { process } = globalThis;",
        "export const mode = process.env.NODE_ENV;",
      ])
    ).toContain("process");
  });
});

function writeModule(fileName: string, source: string): string {
  const filePath = join(workDir, fileName);
  writeFileSync(filePath, `${source}\n`, "utf8");
  return filePath;
}

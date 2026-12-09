import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createFixtureFetch,
  type FixtureRoute,
} from "@repo/app/shared/storybook/fixture-fetch";
import { afterEach, describe, expect, it } from "vitest";
import { storybookModuleAliases } from "../.storybook/module-aliases";
import {
  artifactLinksFixture,
  documentCustomFieldRoutes,
  documentDetailRoutes,
  prdDetailFixture,
} from "../stories/surfaces-v2/fixtures/document-detail-fixtures";
import { customFieldsFixture } from "../stories/surfaces-v2/fixtures/settings-fixtures";

const ORIGIN = "http://localhost";
const DUPLICATE_ALIAS = /Two `exports` entries alias "@repo\/dup"/;
const NO_VITE_EQUIVALENT = /@repo\/cond's `exports` entry "\.\/\*" has no Vite/;

const tempRoots: string[] = [];
afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("storybookModuleAliases workspace scan edges", () => {
  it("skips a packages/ directory that has no package.json", () => {
    const root = tempRepo();
    mkdirSync(path.join(root, "packages", "empty"), { recursive: true });
    writePackage(root, "lib", {
      name: "@repo/lib",
      exports: { ".": "./a.ts" },
    });

    const aliases = storybookModuleAliases(root);

    expect(aliases["@repo/lib"]).toBe(path.join(root, "packages/lib/a.ts"));
  });

  it("throws when two packages alias the same specifier", () => {
    const root = tempRepo();
    writePackage(root, "one", {
      name: "@repo/dup",
      exports: { ".": "./a.ts" },
    });
    writePackage(root, "two", {
      name: "@repo/dup",
      exports: { ".": "./b.ts" },
    });

    expect(() => storybookModuleAliases(root)).toThrow(DUPLICATE_ALIAS);
  });

  it("throws for a pattern export whose conditions name none Vite reads", () => {
    const root = tempRepo();
    writePackage(root, "cond", {
      name: "@repo/cond",
      exports: { "./*": { browser: "./src/*.ts" } },
    });

    expect(() => storybookModuleAliases(root)).toThrow(NO_VITE_EQUIVALENT);
  });

  it("resolves a nested condition object through import/default", () => {
    const root = tempRepo();
    writePackage(root, "nest", {
      name: "@repo/nest",
      exports: { ".": { browser: "./x.ts", import: { default: "./y.ts" } } },
    });

    expect(storybookModuleAliases(root)["@repo/nest"]).toBe(
      path.join(root, "packages/nest/y.ts")
    );
  });
});

describe("document detail fixture routes", () => {
  it("answers direction=source with links targeting the artifact, and any other direction with links it sources", async () => {
    const [template] = artifactLinksFixture;
    if (!template) {
      throw new Error("artifactLinksFixture is empty");
    }
    const produced = {
      ...template,
      id: "l-src",
      sourceId: "doc-a",
      targetId: "x",
    };
    const producer = {
      ...template,
      id: "l-tgt",
      sourceId: "y",
      targetId: "doc-a",
    };
    const routes = documentDetailRoutes(prdDetailFixture, {
      links: [produced, producer],
    });

    expect(
      await read(
        routes,
        "/artifact-links/resolved?artifactId=doc-a&direction=source"
      )
    ).toEqual([JSON.parse(JSON.stringify(producer))]);
    expect(
      await read(
        routes,
        "/artifact-links/resolved?artifactId=doc-a&direction=target"
      )
    ).toEqual([JSON.parse(JSON.stringify(produced))]);
  });

  it("answers the two seeded custom-field values for the document", async () => {
    const values = await read(
      documentCustomFieldRoutes("doc-1"),
      "/documents/doc-1/custom-field-values"
    );

    expect(values).toEqual([
      expectedValue("cf_customer", { textValue: "Northwind Traders" }),
      expectedValue("cf_effort", { numberValue: 3 }),
    ]);
  });
});

function expectedValue(fieldId: string, extra: Record<string, unknown>) {
  const field = customFieldsFixture.find((row) => row.id === fieldId);
  if (!field) {
    throw new Error(`customFieldsFixture lacks ${fieldId}`);
  }
  return {
    customFieldId: fieldId,
    dateValue: null,
    displayValue: null,
    entityId: "doc-1",
    enumValue: null,
    fieldType: field.fieldType,
    id: `doc-1-${fieldId}`,
    multiEnumValues: [],
    name: field.name,
    numberValue: null,
    peopleValues: [],
    referenceValues: [],
    showInTable: field.showInTable,
    textValue: null,
    ...extra,
  };
}

async function read(routes: FixtureRoute[], url: string): Promise<unknown> {
  const response = await createFixtureFetch(routes)(`${ORIGIN}${url}`);
  return ((await response.json()) as { data: unknown }).data;
}

function tempRepo(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "sb-alias-")));
  tempRoots.push(root);
  mkdirSync(path.join(root, "packages"), { recursive: true });
  return root;
}

function writePackage(root: string, dir: string, manifest: object): void {
  const packageDir = path.join(root, "packages", dir);
  mkdirSync(packageDir, { recursive: true });
  writeFileSync(
    path.join(packageDir, "package.json"),
    JSON.stringify(manifest)
  );
}

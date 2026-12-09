import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";

const API_ROOT = join(import.meta.dirname, "..", "..");

const UNSCANNED_DIRECTORIES = new Set([
  "node_modules",
  "__tests__",
  ".next",
  ".turbo",
  "generated",
]);

const ORGANIZATIONS_UPDATE =
  /\bUPDATE\s+(?:ONLY\s+)?(?:"?public"?\s*\.\s*)?"?organizations"?\b/i;

const MENTIONS_TABLE = /organizations/i;

const ASSIGNS_UPDATED_AT = /"?\bupdated_at\b"?\s*=/;

const GREATEST_UPDATED_AT = /\bGREATEST\s*\(\s*"?\bupdated_at\b"?/i;

const BEFORE_WHERE = /^[\s\S]*?(?=\bWHERE\b|$)/i;

const SQL_COMMENTS = /--[^\n]*|\/\*[\s\S]*?\*\//g;

function isProductionModule(fileName: string): boolean {
  return (
    fileName.endsWith(".ts") &&
    !(fileName.endsWith(".test.ts") || fileName.endsWith(".d.ts"))
  );
}

function collectModules(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!UNSCANNED_DIRECTORIES.has(entry.name)) {
        found.push(...collectModules(path));
      }
    } else if (isProductionModule(entry.name)) {
      found.push(path);
    }
  }
  return found;
}

function staticStatementTexts(sourceFile: ts.SourceFile): string[] {
  const texts: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isTemplateExpression(node)) {
      texts.push(
        node.head.text +
          node.templateSpans.map((span) => span.literal.text).join(" ")
      );
    } else if (
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isStringLiteral(node)
    ) {
      texts.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(sourceFile, visit);
  return texts;
}

type OrganizationUpdate = {
  readonly module: string;
  readonly statement: string;
};

function findOrganizationUpdates(): OrganizationUpdate[] {
  const updates: OrganizationUpdate[] = [];
  for (const path of collectModules(API_ROOT)) {
    const source = readFileSync(path, "utf8");
    if (!MENTIONS_TABLE.test(source)) {
      continue;
    }
    const parsed = ts.createSourceFile(
      path,
      source,
      ts.ScriptTarget.Latest,
      true
    );
    for (const literal of staticStatementTexts(parsed)) {
      const statement = literal.replace(SQL_COMMENTS, " ");
      if (ORGANIZATIONS_UPDATE.test(statement)) {
        updates.push({
          module: path.slice(API_ROOT.length + 1),
          statement,
        });
      }
    }
  }
  return updates;
}

const KNOWN_WRITERS = [
  "app/onboarding/service.ts",
  "app/settings/frustration-setting-service.ts",
  "lib/organization-settings-write.ts",
] as const;

describe('raw UPDATE "organizations" statements set updated_at (ISS-7157)', () => {
  const updates = findOrganizationUpdates();

  it("finds the raw organization updates it exists to judge", () => {
    const modules = new Set(updates.map((update) => update.module));
    expect(KNOWN_WRITERS.filter((module) => !modules.has(module))).toEqual([]);
  });

  it("assigns updated_at in every one of them", () => {
    const omitting = updates.filter(
      (update) => !ASSIGNS_UPDATED_AT.test(setRegion(update))
    );
    expect(omitting.map((update) => update.module)).toEqual([]);
  });

  it("raises updated_at through GREATEST in every one of them, so no writer can move it backwards", () => {
    const unguarded = updates.filter(
      (update) => !GREATEST_UPDATED_AT.test(setRegion(update))
    );
    expect(unguarded.map((update) => update.module)).toEqual([]);
  });
});

function setRegion(update: OrganizationUpdate): string {
  return BEFORE_WHERE.exec(update.statement)?.[0] ?? "";
}

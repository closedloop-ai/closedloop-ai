import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { SettingsPanelId as SettingsPanelIdValues } from "@repo/api/src/types/settings-panel";
import ts from "typescript6";
import { describe, expect, it } from "vitest";
import {
  SETTINGS_MIGRATION_HTTP_METHODS,
  SETTINGS_MIGRATION_INVENTORY,
  type SettingsMigrationEntry,
  SettingsMigrationHttpMethod,
  SettingsMigrationSubject,
} from "@/lib/settings-migration/settings-migration-inventory";

const REPO_ROOT = path.resolve(process.cwd(), "..", "..");

const HTTP_METHOD_NAMES = new Set<string>(SETTINGS_MIGRATION_HTTP_METHODS);

const endpointRows = SETTINGS_MIGRATION_INVENTORY.filter(
  (entry) => entry.subject === SettingsMigrationSubject.Endpoint
);

function exportedHttpMethods(
  absolutePath: string
): readonly SettingsMigrationHttpMethod[] {
  const source = ts.createSourceFile(
    absolutePath,
    readFileSync(absolutePath, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  const found = new Set<SettingsMigrationHttpMethod>();

  for (const statement of source.statements) {
    const isExported = ts
      .getModifiers(statement as ts.HasModifiers)
      ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    if (!isExported) {
      continue;
    }
    for (const name of declaredNames(statement)) {
      if (HTTP_METHOD_NAMES.has(name)) {
        found.add(name as SettingsMigrationHttpMethod);
      }
    }
  }
  return [...found].sort();
}

function declaredNames(statement: ts.Statement): readonly string[] {
  if (ts.isFunctionDeclaration(statement)) {
    return statement.name ? [statement.name.text] : [];
  }
  if (!ts.isVariableStatement(statement)) {
    return [];
  }
  return statement.declarationList.declarations.flatMap((declaration) =>
    ts.isIdentifier(declaration.name) ? [declaration.name.text] : []
  );
}

function sorted(
  methods: readonly SettingsMigrationHttpMethod[]
): readonly SettingsMigrationHttpMethod[] {
  return [...methods].sort();
}

function rowFor(legacy: string): SettingsMigrationEntry {
  const row = SETTINGS_MIGRATION_INVENTORY.find(
    (entry) => entry.legacy === legacy
  );
  if (!row) {
    throw new Error(`no inventory row named ${legacy}`);
  }
  return row;
}

describe("AC1 the inventory cites files that exist", () => {
  it.each(SETTINGS_MIGRATION_INVENTORY.map((entry) => [entry.legacy, entry]))(
    "%s",
    (_legacy, entry) => {
      expect(existsSync(path.join(REPO_ROOT, entry.legacyOwner))).toBe(true);
    }
  );

  it("cites at least one owner in each of the five subjects", () => {
    for (const subject of Object.values(SettingsMigrationSubject)) {
      expect(
        SETTINGS_MIGRATION_INVENTORY.some((entry) => entry.subject === subject)
      ).toBe(true);
    }
  });
});

describe("AC1 every endpoint row names the methods its route really exports", () => {
  it("declares methods on endpoint rows and on nothing else", () => {
    for (const entry of SETTINGS_MIGRATION_INVENTORY) {
      const declaresMethods = entry.methods !== undefined;
      expect(declaresMethods).toBe(
        entry.subject === SettingsMigrationSubject.Endpoint
      );
    }
  });

  it.each(endpointRows.map((entry) => [entry.legacy, entry]))(
    "%s",
    (_legacy, entry) => {
      const absolutePath = path.join(REPO_ROOT, entry.legacyOwner);
      expect(sorted(entry.methods ?? [])).toEqual(
        exportedHttpMethods(absolutePath)
      );
    }
  );
});

describe("AC1 the verbs the previous inventory got wrong", () => {
  it("workspace identity is PUT, never PATCH", () => {
    expect(rowFor("/organizations/{id}").methods).toEqual([
      SettingsMigrationHttpMethod.Get,
      SettingsMigrationHttpMethod.Put,
    ]);
  });

  it("the scoped Anthropic key routes are write-only", () => {
    const writeOnly = [
      SettingsMigrationHttpMethod.Put,
      SettingsMigrationHttpMethod.Delete,
    ];
    expect(rowFor("/settings/api-keys/org").methods).toEqual(writeOnly);
    expect(rowFor("/settings/api-keys/user").methods).toEqual(writeOnly);
  });

  it("a platform API key can be revoked but never re-read", () => {
    expect(rowFor("/api-keys/{id}").methods).toEqual([
      SettingsMigrationHttpMethod.Delete,
    ]);
  });
});

describe("AC1 the rows no v2 panel owns are recorded as unowned", () => {
  it.each(["/integrations/github", "User.githubUsername"])(
    "%s has no v2 owner",
    (legacy) => {
      expect(rowFor(legacy).v2Panel).toBeNull();
    }
  );

  it("still names an owner for the rows a v2 panel really does implement", () => {
    expect(rowFor("/api-keys").v2Panel).toBe(SettingsPanelIdValues.ApiKeys);
  });

  it.each([
    [
      "/{orgSlug}/settings?tab=integrations#anthropic-api-key",
      SettingsPanelIdValues.ApiKeys,
    ],
    ["/settings/api-keys", SettingsPanelIdValues.ApiKeys],
    ["/settings/api-keys/org", SettingsPanelIdValues.ApiKeys],
    ["/settings/api-keys/user", SettingsPanelIdValues.ApiKeys],
    [
      "Organization.claudeApiKeyEncrypted, claudeApiKeyLastFour, claudeApiKeySetAt",
      SettingsPanelIdValues.ApiKeys,
    ],
    ["/settings/pensero", SettingsPanelIdValues.ApiKeys],
    ["/integrations/google", SettingsPanelIdValues.Plugins],
  ])("%s is owned by the panel ISS-10316 mounted it on", (legacy, panel) => {
    expect(rowFor(legacy).v2Panel).toBe(panel);
  });
});

describe("the AST reader itself", () => {
  it("reads both export forms and ignores prose and non-methods", () => {
    const fixture = path.join(
      REPO_ROOT,
      "apps/api/app/desktop/device-onboarding/start/route.ts"
    );
    expect(exportedHttpMethods(fixture)).toEqual([
      SettingsMigrationHttpMethod.Post,
    ]);
  });

  it("reports nothing for a module that exports no route handler", () => {
    const fixture = path.join(
      REPO_ROOT,
      "apps/app/lib/settings-migration/settings-migration-inventory.ts"
    );
    expect(exportedHttpMethods(fixture)).toEqual([]);
  });
});

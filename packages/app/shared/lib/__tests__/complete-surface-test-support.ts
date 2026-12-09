import { readFileSync } from "node:fs";
import ts from "typescript6";
import {
  type CompleteSurfaceEntry,
  SurfaceMastery,
} from "../complete-surface-registry";

export function exportedNames(absolutePath: string): readonly string[] {
  const source = ts.createSourceFile(
    absolutePath,
    readFileSync(absolutePath, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const names: string[] = [];
  for (const statement of source.statements) {
    if (!hasExportModifier(statement)) {
      continue;
    }
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      names.push(statement.name.text);
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          names.push(declaration.name.text);
        }
      }
    }
  }
  return names;
}

export function countOfMastery(
  entries: readonly CompleteSurfaceEntry[],
  mastery: SurfaceMastery
): number {
  return entries.filter((entry) => entry.mastery === mastery).length;
}

export function hostPathsOfEntry(
  entry: CompleteSurfaceEntry
): readonly string[] {
  if (entry.mastery === SurfaceMastery.Mastered) {
    return [entry.webHost, entry.desktopHost, ...(entry.legacyHosts ?? [])];
  }
  if (entry.mastery === SurfaceMastery.Partial) {
    return [entry.webHost, entry.desktopHost];
  }
  if (entry.mastery === SurfaceMastery.SingleHost) {
    return [entry.presentHost];
  }
  return [];
}

export function ownerOfEntry(
  entry: CompleteSurfaceEntry
): { module: string; exportName: string } | undefined {
  if (
    entry.mastery === SurfaceMastery.IntentionallyExcluded ||
    entry.mastery === SurfaceMastery.Undecided
  ) {
    return undefined;
  }
  return entry.owner ?? undefined;
}

function hasExportModifier(statement: ts.Statement): boolean {
  return (
    ts.canHaveModifiers(statement) &&
    (ts.getModifiers(statement) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
    )
  );
}

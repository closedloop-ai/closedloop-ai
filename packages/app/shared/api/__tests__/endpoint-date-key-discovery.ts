import { basename, dirname, join, relative } from "node:path";
import ts from "typescript6";
import type { EndpointStringOnlyDateKeys } from "../endpoint-date-revival-table";
import {
  collectRoutePayloadTypes,
  indexContractDeclarations,
  type ParsedSources,
  ROUTE_ROOT,
  walkPayloads,
} from "./date-revival-discovery";

const ROUTE_FILE = /^route\.tsx?$/;
const DYNAMIC_SEGMENT = /^\[.*\]$/;
const HTTP_METHOD_EXPORTS = new Set([
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "PATCH",
  "POST",
  "PUT",
]);
const API_ALIAS_PREFIX = "@/";
const API_ROOT = "apps/api";
const MODULE_SUFFIXES = [".ts", ".tsx", "/index.ts", "/index.tsx"];

export type EndpointDateKeyProfile = {
  route: string;
  dateKeys: ReadonlySet<string>;
  stringKeys: ReadonlySet<string>;
};

export function discoverEndpointDateKeyProfiles(
  sources: ParsedSources
): EndpointDateKeyProfile[] {
  const index = indexContractDeclarations(sources.contractSources);
  const { servedUrls, payloadsByUrl } = groupPayloadsByUrl(
    sources.routeSources
  );

  const profiles: EndpointDateKeyProfile[] = [];
  for (const [route, payloads] of payloadsByUrl) {
    if (!servedUrls.has(route)) {
      continue;
    }
    const walked = walkPayloads(payloads, index);
    profiles.push({
      dateKeys: walked.keys,
      route,
      stringKeys: walked.stringKeys,
    });
  }
  return profiles.sort((left, right) => left.route.localeCompare(right.route));
}

export function deriveEndpointStringOnlyDateKeys(
  profiles: readonly EndpointDateKeyProfile[],
  revivalKeys: ReadonlySet<string>,
  servedRoutes: readonly string[]
): EndpointStringOnlyDateKeys[] {
  const suppressions = collectEndpointKeys(
    profiles,
    revivalKeys,
    (profile, key) => profile.stringKeys.has(key) && !profile.dateKeys.has(key)
  );
  return [...suppressions, ...shadowRoutes(suppressions, servedRoutes)].sort(
    (left, right) => left.route.localeCompare(right.route)
  );
}

export function discoverServedRouteUrls(sources: ParsedSources): string[] {
  return [...groupPayloadsByUrl(sources.routeSources).servedUrls].sort();
}

export function discoverEndpointDateKeyConflicts(
  profiles: readonly EndpointDateKeyProfile[],
  revivalKeys: ReadonlySet<string>
): EndpointStringOnlyDateKeys[] {
  return collectEndpointKeys(
    profiles,
    revivalKeys,
    (profile, key) => profile.stringKeys.has(key) && profile.dateKeys.has(key)
  );
}

function routeUrlForSourceFile(fileName: string): string {
  const dir = dirname(relative(ROUTE_ROOT, fileName));
  return dir === "." ? "/" : `/${dir}`;
}

function groupPayloadsByUrl(routeSources: readonly ts.SourceFile[]): {
  servedUrls: Set<string>;
  payloadsByUrl: Map<string, ts.TypeNode[]>;
} {
  const byFileName = new Map(
    routeSources.map((source) => [source.fileName, source] as const)
  );
  const servedUrls = new Set<string>();
  const payloadsByUrl = new Map<string, ts.TypeNode[]>();
  for (const source of routeSources) {
    if (!ROUTE_FILE.test(basename(source.fileName))) {
      continue;
    }
    const url = routeUrlForSourceFile(source.fileName);
    servedUrls.add(url);
    const payloads = collectRoutePayloadTypes(
      installedHandlerModules(source, byFileName)
    );
    if (payloads.length > 0) {
      payloadsByUrl.set(url, payloads);
    }
  }
  return { payloadsByUrl, servedUrls };
}

function shadowRoutes(
  suppressions: readonly EndpointStringOnlyDateKeys[],
  servedRoutes: readonly string[]
): EndpointStringOnlyDateKeys[] {
  const described = new Set(suppressions.map((row) => row.route));
  const patterns = suppressions.map((row) => toSegments(row.route));
  return servedRoutes
    .filter((route) => !described.has(route))
    .filter((route) => {
      const segments = toSegments(route);
      return patterns.some((pattern) => capturesRoute(pattern, segments));
    })
    .map((route) => ({ keys: [], route }));
}

function capturesRoute(
  pattern: readonly string[],
  segments: readonly string[]
): boolean {
  return (
    pattern.length === segments.length &&
    pattern.every(
      (segment, index) =>
        DYNAMIC_SEGMENT.test(segment) ||
        DYNAMIC_SEGMENT.test(segments[index]) ||
        segment === segments[index]
    )
  );
}

function toSegments(route: string): string[] {
  return route.split("/").filter((segment) => segment.length > 0);
}

function installedHandlerModules(
  route: ts.SourceFile,
  byFileName: ReadonlyMap<string, ts.SourceFile>
): ts.SourceFile[] {
  const modules = [route];
  const visited = new Set([route.fileName]);
  const queue: { source: ts.SourceFile; isRoute: boolean }[] = [
    { isRoute: true, source: route },
  ];
  while (queue.length > 0) {
    const current = queue.pop();
    if (!current) {
      break;
    }
    for (const fileName of installedModuleFiles(
      current.source,
      current.isRoute
    )) {
      const next = byFileName.get(fileName);
      if (!next || visited.has(fileName)) {
        continue;
      }
      visited.add(fileName);
      modules.push(next);
      queue.push({ isRoute: false, source: next });
    }
  }
  return modules;
}

function installedModuleFiles(
  source: ts.SourceFile,
  isRoute: boolean
): string[] {
  const imports = importedBindingModules(source);
  const names: string[] = [];
  for (const initializer of exportedHandlerNodes(source, isRoute)) {
    collectIdentifierNames(initializer, names);
  }
  const files: string[] = [];
  for (const name of names) {
    const specifier = imports.get(name);
    const base = specifier && routeModuleBase(specifier, source.fileName);
    if (!base) {
      continue;
    }
    files.push(...MODULE_SUFFIXES.map((suffix) => `${base}${suffix}`));
  }
  return files;
}

function routeModuleBase(
  specifier: string,
  fromFile: string
): string | undefined {
  if (specifier.startsWith(API_ALIAS_PREFIX)) {
    return join(API_ROOT, specifier.slice(API_ALIAS_PREFIX.length));
  }
  if (specifier.startsWith(".")) {
    return join(dirname(fromFile), specifier);
  }
  return undefined;
}

function importedBindingModules(source: ts.SourceFile): Map<string, string> {
  const bindings = new Map<string, string>();
  for (const statement of source.statements) {
    if (
      !(
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.importClause
      )
    ) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    if (clause.name) {
      bindings.set(clause.name.text, specifier);
    }
    for (const name of boundNames(clause.namedBindings)) {
      bindings.set(name, specifier);
    }
  }
  return bindings;
}

function boundNames(bindings: ts.NamedImportBindings | undefined): string[] {
  if (!bindings) {
    return [];
  }
  if (ts.isNamespaceImport(bindings)) {
    return [bindings.name.text];
  }
  return bindings.elements.map((element) => element.name.text);
}

function exportedHandlerNodes(
  source: ts.SourceFile,
  isRoute: boolean
): ts.Node[] {
  const nodes: ts.Node[] = [];
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement)) {
      if (!isRoute && hasExportModifier(statement)) {
        nodes.push(statement);
      }
      continue;
    }
    if (!(ts.isVariableStatement(statement) && hasExportModifier(statement))) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (declaration.initializer && isInstalledExport(declaration, isRoute)) {
        nodes.push(declaration.initializer);
      }
    }
  }
  return nodes;
}

function isInstalledExport(
  declaration: ts.VariableDeclaration,
  isRoute: boolean
): boolean {
  if (!isRoute) {
    return true;
  }
  return (
    ts.isIdentifier(declaration.name) &&
    HTTP_METHOD_EXPORTS.has(declaration.name.text)
  );
}

function hasExportModifier(
  statement: ts.VariableStatement | ts.FunctionDeclaration
): boolean {
  return (statement.modifiers ?? []).some(
    (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
  );
}

function collectIdentifierNames(node: ts.Node, out: string[]): void {
  const walk = (child: ts.Node) => {
    if (ts.isIdentifier(child)) {
      out.push(child.text);
    }
    ts.forEachChild(child, walk);
  };
  walk(node);
}

function collectEndpointKeys(
  profiles: readonly EndpointDateKeyProfile[],
  revivalKeys: ReadonlySet<string>,
  matches: (profile: EndpointDateKeyProfile, key: string) => boolean
): EndpointStringOnlyDateKeys[] {
  const rows: EndpointStringOnlyDateKeys[] = [];
  for (const profile of profiles) {
    const keys = [...revivalKeys].filter((key) => matches(profile, key)).sort();
    if (keys.length > 0) {
      rows.push({ keys, route: profile.route });
    }
  }
  return rows;
}

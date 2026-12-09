import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  PRESENTATION,
  type SurfaceCapabilityKind,
} from "@repo/app/shared/lib/surface-capability-kind";
import ts from "typescript6";
import { parseTsx as parse, propsPassedOnAnyMount } from "./jsx-mount-props";
import { localNamesFor } from "./renders-imported-component";
import { resolveModuleFile } from "./resolve-workspace-module";
import { gatedClaimProblem } from "./surface-capability-gate";

export const SUPPLIED = "supplied" as const;

export type NotSupported = { readonly notSupported: string };

export type InertCapability =
  | { readonly inertWithout: string }
  | { readonly inertUnder: string };

export type GatedCapability = { readonly gatedOn: string };

export type CapabilityClassification =
  | typeof SUPPLIED
  | NotSupported
  | InertCapability
  | GatedCapability;

export type HostCapabilityLedger = {
  readonly hostPath: string;
  readonly componentPath: string;
  readonly componentName: string;
  readonly componentModule: string;
  readonly kinds: Readonly<Record<string, SurfaceCapabilityKind>>;
  readonly capabilities: Readonly<Record<string, CapabilityClassification>>;
};

export function declaredOptionalProps(
  code: string,
  componentName: string,
  componentFile?: string
): ReadonlySet<string> {
  const source = parse(code);
  const declaration = findFunction(source, componentName);
  if (!declaration) {
    throw new Error(
      `surface-capability-parity: no function declaration named "${componentName}" — the check cannot read its props.`
    );
  }
  const [parameter] = declaration.parameters;
  const typeNode = parameter?.type;
  if (!typeNode) {
    throw new Error(
      `surface-capability-parity: "${componentName}" does not take a single typed prop parameter — the check cannot read its props.`
    );
  }
  const declared = resolvePropTypeLiteral({
    componentFile,
    componentName,
    source,
    typeNode,
  });
  const names = new Set<string>();
  for (const member of declared.literal.members) {
    if (ts.isPropertySignature(member) && member.questionToken) {
      names.add(member.name.getText(declared.source));
    }
  }
  return names;
}

export function capabilityDrift({
  declaredOptional,
  hostCode,
  ledger,
  supplied,
}: {
  declaredOptional: ReadonlySet<string>;
  hostCode?: string;
  ledger: HostCapabilityLedger;
  supplied: ReadonlySet<string>;
}): string[] {
  const problems: string[] = [];
  const { capabilities, componentName, hostPath, kinds } = ledger;
  for (const prop of [...declaredOptional].sort()) {
    if (!Object.hasOwn(kinds, prop)) {
      problems.push(
        `${hostPath}: capability "${prop}" is optional on ${componentName} but its capability-kind map declares no kind for it. Classify it beside the prop type as host-capability or presentation.`
      );
    }
    if (!Object.hasOwn(capabilities, prop)) {
      problems.push(
        `${hostPath}: capability "${prop}" is optional on ${componentName} but this host classifies it nowhere. ${remedyFor(kinds[prop], "record")}`
      );
    }
  }
  for (const prop of Object.keys(capabilities).sort()) {
    if (!declaredOptional.has(prop)) {
      problems.push(
        `${hostPath}: capability "${prop}" is classified here but ${componentName} no longer declares it as optional. Drop the stale entry.`
      );
      continue;
    }
    problems.push(
      ...classificationProblems({ hostCode, ledger, prop, supplied })
    );
  }
  problems.push(...inertCycleProblems(ledger));
  return problems;
}

export function productionMountsOf({
  exportName,
  moduleSuffix,
  repoRoot,
  searchRoots,
}: {
  exportName: string;
  moduleSuffix: string;
  repoRoot: string;
  searchRoots: readonly string[];
}): string[] {
  const mounts: string[] = [];
  for (const candidate of productionSources(repoRoot, searchRoots)) {
    if (!candidate.code.includes(moduleSuffix)) {
      continue;
    }
    if (mountsComponent(candidate.code, moduleSuffix, exportName)) {
      mounts.push(candidate.relative);
    }
  }
  return mounts.sort();
}

function productionSources(
  repoRoot: string,
  searchRoots: readonly string[]
): readonly { code: string; relative: string }[] {
  const key = `${repoRoot}\u0000${searchRoots.join(",")}`;
  const cached = sourceCache.get(key);
  if (cached) {
    return cached;
  }
  const sources: { code: string; relative: string }[] = [];
  for (const root of searchRoots) {
    for (const file of walkTsx(path.join(repoRoot, root))) {
      const relative = path.relative(repoRoot, file).split(path.sep).join("/");
      if (isFixturePath(relative)) {
        continue;
      }
      sources.push({ code: readFileSync(file, "utf8"), relative });
    }
  }
  sourceCache.set(key, sources);
  return sources;
}

function mountsComponent(
  code: string,
  moduleSuffix: string,
  exportName: string
): boolean {
  const source = parse(code);
  const locals = new Set<string>();
  for (const statement of source.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text.endsWith(moduleSuffix)
    ) {
      for (const name of localNamesFor(
        source,
        statement.moduleSpecifier.text,
        exportName
      )) {
        locals.add(name);
      }
    }
  }
  if (locals.size === 0) {
    return false;
  }
  let rendered = false;
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
      locals.has(node.tagName.getText(source))
    ) {
      rendered = true;
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return rendered;
}

function isFixturePath(relative: string): boolean {
  return (
    relative.includes("__tests__") ||
    relative.includes("/test-fixtures/") ||
    relative.includes(".stories.") ||
    relative.includes("-demo.") ||
    relative.startsWith("apps/storybook/stories/") ||
    relative.startsWith("apps/prototypes/")
  );
}

function* walkTsx(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name)) {
        continue;
      }
      yield* walkTsx(full);
      continue;
    }
    if (entry.name.endsWith(".tsx")) {
      yield full;
    }
  }
}

function resolvePropTypeLiteral({
  componentFile,
  componentName,
  source,
  typeNode,
}: {
  componentFile: string | undefined;
  componentName: string;
  source: ts.SourceFile;
  typeNode: ts.TypeNode;
}): { literal: ts.TypeLiteralNode; source: ts.SourceFile } {
  if (ts.isTypeLiteralNode(typeNode)) {
    return { literal: typeNode, source };
  }
  if (
    !(ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName))
  ) {
    throw new Error(
      `surface-capability-parity: "${componentName}" does not take a single inline prop type literal — the check cannot read its props.`
    );
  }
  const aliasName = typeNode.typeName.text;
  const local = aliasLiteralIn(source, aliasName);
  if (local) {
    return { literal: local, source };
  }
  const imported = importedAliasLiteral({
    aliasName,
    componentFile,
    componentName,
    source,
  });
  return imported;
}

function aliasLiteralIn(
  source: ts.SourceFile,
  aliasName: string
): ts.TypeLiteralNode | undefined {
  for (const statement of source.statements) {
    if (
      ts.isTypeAliasDeclaration(statement) &&
      statement.name.text === aliasName &&
      ts.isTypeLiteralNode(statement.type)
    ) {
      return statement.type;
    }
  }
  return undefined;
}

function importedAliasLiteral({
  aliasName,
  componentFile,
  componentName,
  source,
}: {
  aliasName: string;
  componentFile: string | undefined;
  componentName: string;
  source: ts.SourceFile;
}): { literal: ts.TypeLiteralNode; source: ts.SourceFile } {
  const origin = importOriginOf(source, aliasName);
  if (!(origin && componentFile)) {
    throw new Error(
      `surface-capability-parity: "${componentName}" types its props as "${aliasName}", which the check cannot resolve to a type literal. Declare it in the component's own module, or import it from a relative sibling.`
    );
  }
  const resolved = resolveModuleFile(componentFile, origin.moduleSpecifier);
  if (!resolved) {
    throw new Error(
      `surface-capability-parity: "${componentName}" imports its prop type "${aliasName}" from "${origin.moduleSpecifier}", which the check cannot resolve to a file.`
    );
  }
  const declaring = parse(readFileSync(resolved, "utf8"));
  const literal = aliasLiteralIn(declaring, origin.exportedName);
  if (!literal) {
    throw new Error(
      `surface-capability-parity: "${origin.exportedName}" in "${origin.moduleSpecifier}" is not a plain type literal, so the props "${componentName}" accepts cannot be read.`
    );
  }
  return { literal, source: declaring };
}

function importOriginOf(
  source: ts.SourceFile,
  localName: string
): { exportedName: string; moduleSpecifier: string } | undefined {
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
    if (!(bindings && ts.isNamedImports(bindings))) {
      continue;
    }
    for (const element of bindings.elements) {
      if (element.name.text === localName) {
        return {
          exportedName: element.propertyName?.text ?? element.name.text,
          moduleSpecifier: statement.moduleSpecifier.text,
        };
      }
    }
  }
  return undefined;
}

function findFunction(
  source: ts.SourceFile,
  name: string
): ts.FunctionDeclaration | undefined {
  let match: ts.FunctionDeclaration | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) {
      match = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  return match;
}

const SKIPPED_DIRS = new Set([
  ".next",
  ".turbo",
  "build",
  "dist",
  "e2e",
  "generated",
  "node_modules",
  "storybook-static",
]);

const sourceCache = new Map<string, { code: string; relative: string }[]>();

export function unledgeredMounts({
  componentName,
  ledgers,
  mounts,
}: {
  componentName: string;
  ledgers: readonly HostCapabilityLedger[];
  mounts: readonly string[];
}): string[] {
  const ledgered = new Set(
    ledgers
      .filter((entry) => entry.componentName === componentName)
      .map((entry) => entry.hostPath)
  );
  return mounts.filter((mount) => !ledgered.has(mount));
}

function remedyFor(
  kind: SurfaceCapabilityKind | undefined,
  verb: "record" | "reclassify"
): string {
  if (kind === PRESENTATION) {
    return `Pass it, or ${verb} it as inertWithout the companion this host withholds — "notSupported" is not available to a presentation prop.`;
  }
  return `Pass it, or ${verb} it as notSupported with the reason.`;
}

function classificationProblems({
  hostCode,
  ledger,
  prop,
  supplied,
}: {
  hostCode: string | undefined;
  ledger: HostCapabilityLedger;
  prop: string;
  supplied: ReadonlySet<string>;
}): string[] {
  const { capabilities, componentName, hostPath, kinds } = ledger;
  const classification = capabilities[prop] as CapabilityClassification;
  const isSupplied = supplied.has(prop);
  if (classification === SUPPLIED) {
    if (isSupplied) {
      return [];
    }
    return [
      `${hostPath}: capability "${prop}" is classified supplied but this host does not pass it to ${componentName}, so the affordance never renders. ${remedyFor(kinds[prop], "reclassify")}`,
    ];
  }
  if (isSupplied) {
    return [
      `${hostPath}: capability "${prop}" is classified ${describeClassification(classification)} but this host does pass it to ${componentName}. Reclassify it as supplied.`,
    ];
  }
  if ("notSupported" in classification) {
    return notSupportedProblems({
      ledger,
      prop,
      reason: classification.notSupported,
    });
  }
  if ("gatedOn" in classification) {
    return gatedProblems({
      gate: classification.gatedOn,
      hostCode,
      ledger,
      prop,
    });
  }
  return inertProblems({
    companion:
      "inertUnder" in classification
        ? classification.inertUnder
        : classification.inertWithout,
    ledger,
    prop,
    requiresSuppliedCompanion: "inertUnder" in classification,
  });
}

function describeClassification(
  classification: NotSupported | InertCapability | GatedCapability
): string {
  if ("notSupported" in classification) {
    return `notSupported ("${classification.notSupported}")`;
  }
  if ("gatedOn" in classification) {
    return `gated on "${classification.gatedOn}"`;
  }
  if ("inertWithout" in classification) {
    return `inert without "${classification.inertWithout}"`;
  }
  return `inert under "${classification.inertUnder}"`;
}

function notSupportedProblems({
  ledger,
  prop,
  reason,
}: {
  ledger: HostCapabilityLedger;
  prop: string;
  reason: string;
}): string[] {
  const { componentName, hostPath, kinds } = ledger;
  const problems: string[] = [];
  if (kinds[prop] === PRESENTATION) {
    problems.push(
      `${hostPath}: capability "${prop}" is presentation on ${componentName}, so "notSupported" cannot be true of it — nothing stops this host passing a value, and omitting it silently swaps in the surface's own default. Pass it, or declare it inertWithout the companion this host withholds.`
    );
  }
  const shape = reasonShapeProblem(reason);
  if (shape) {
    problems.push(`${hostPath}: capability "${prop}" ${shape}`);
  }
  return problems;
}

function reasonShapeProblem(reason: string): string | undefined {
  const trimmed = reason.trim();
  if (!trimmed) {
    return "is notSupported with no reason at all. State why this host cannot support it.";
  }
  if (BARE_CROSS_REFERENCE.test(trimmed)) {
    return `gives "${trimmed}" as its notSupported reason, which only points at another entry instead of stating why this host cannot support it. Say what this host lacks, or declare it inertWithout/inertUnder that entry so the guard checks the dependency rather than a reader grading a sentence.`;
  }
  if (trimmed.length < MIN_NOT_SUPPORTED_REASON_LENGTH) {
    return `gives "${trimmed}" as its notSupported reason, which is too short to state why this host cannot support it.`;
  }
  return undefined;
}

function gatedProblems({
  gate,
  hostCode,
  ledger,
  prop,
}: {
  gate: string;
  hostCode: string | undefined;
  ledger: HostCapabilityLedger;
  prop: string;
}): string[] {
  const problem = gatedClaimProblem({
    exportName: ledger.componentName,
    gate,
    hostCode,
    moduleSpecifier: ledger.componentModule,
    prop,
    suppliedOnAnyMount:
      hostCode === undefined
        ? undefined
        : propsPassedOnAnyMount(
            hostCode,
            ledger.componentModule,
            ledger.componentName
          ),
  });
  return problem ? [`${ledger.hostPath}: capability "${prop}" ${problem}`] : [];
}

function inertProblems({
  companion,
  ledger,
  prop,
  requiresSuppliedCompanion,
}: {
  companion: string;
  ledger: HostCapabilityLedger;
  prop: string;
  requiresSuppliedCompanion: boolean;
}): string[] {
  const { capabilities, hostPath } = ledger;
  const form = requiresSuppliedCompanion ? "inert under" : "inert without";
  if (companion === prop) {
    return [
      `${hostPath}: capability "${prop}" is declared ${form} itself, which asserts nothing. Name the OTHER capability that makes it inert.`,
    ];
  }
  if (!Object.hasOwn(capabilities, companion)) {
    return [
      `${hostPath}: capability "${prop}" is declared ${form} "${companion}", which this host classifies nowhere. Name a capability this ledger carries.`,
    ];
  }
  const companionSupplied = capabilities[companion] === SUPPLIED;
  if (companionSupplied === requiresSuppliedCompanion) {
    return [];
  }
  if (requiresSuppliedCompanion) {
    return [
      `${hostPath}: capability "${prop}" is declared inert under "${companion}", but this host does not supply "${companion}", so nothing supersedes it and its own value is what the surface would use. Pass it.`,
    ];
  }
  return [
    `${hostPath}: capability "${prop}" is declared inert without "${companion}", but this host DOES supply "${companion}", so the affordance it configures renders and omitting it changes what the reader sees. Pass it.`,
  ];
}

const BARE_CROSS_REFERENCE =
  /^(?:see(?:\s+also)?|same\s+as|as\s+(?:above|per)|ditto)\b[^.!?]*[.!?]?$/i;

const MIN_NOT_SUPPORTED_REASON_LENGTH = 40;

function inertCompanion(
  classification: CapabilityClassification
): string | undefined {
  if (typeof classification !== "object") {
    return undefined;
  }
  if ("inertWithout" in classification) {
    return classification.inertWithout;
  }
  if ("inertUnder" in classification) {
    return classification.inertUnder;
  }
  return undefined;
}

function inertCycleProblems(ledger: HostCapabilityLedger): string[] {
  const { capabilities, hostPath } = ledger;
  const companionOf = new Map<string, string>();
  for (const [prop, classification] of Object.entries(capabilities)) {
    const companion = inertCompanion(classification);
    if (companion !== undefined && companion !== prop) {
      companionOf.set(prop, companion);
    }
  }
  const problems: string[] = [];
  const reported = new Set<string>();
  for (const start of [...companionOf.keys()].sort()) {
    const cycle = cycleFrom(start, companionOf);
    if (!cycle) {
      continue;
    }
    const key = cycle.join(" → ");
    if (reported.has(key)) {
      continue;
    }
    reported.add(key);
    const chain = [...cycle, cycle[0]].map((name) => `"${name}"`).join(" → ");
    problems.push(
      `${hostPath}: capabilities ${chain} declare one another inert in a closed ring, so every claim in it is vouched for only by another member and all of them can be withheld with nothing checked. Break the ring: at least one of them must be passed, or answered as notSupported with the reason.`
    );
  }
  return problems;
}

function cycleFrom(
  start: string,
  companionOf: ReadonlyMap<string, string>
): string[] | undefined {
  const walked: string[] = [];
  const seen = new Set<string>();
  let node: string | undefined = start;
  while (node !== undefined && !seen.has(node)) {
    seen.add(node);
    walked.push(node);
    node = companionOf.get(node);
  }
  if (node === undefined) {
    return undefined;
  }
  const ring = walked.slice(walked.indexOf(node));
  const pivot = ring.indexOf([...ring].sort()[0]);
  return [...ring.slice(pivot), ...ring.slice(0, pivot)];
}
